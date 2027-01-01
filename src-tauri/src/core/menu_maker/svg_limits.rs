//! Refuses an SVG that stands for more than the app will draw, before `usvg` reads it.
//!
//! A small file can stand for a large picture. A `<use>` is replaced by what it points to: ten
//! of them that each copy the one before twice stand for a thousand elements, thirty for a
//! billion. And what an element draws can go through a link to a clip path, a mask, a pattern, a
//! marker or a filter, whose content has links of its own. `usvg` and `resvg` follow these one
//! inside another and limit only how deep a `<use>` goes, so a flat file with a few hundred clip
//! paths in a row runs out of stack. That does not fail, it ends the app.
//!
//! So elements, `<use>` and links count against one limit on how deep they are in each other. The
//! walk that counts them never goes deeper than that limit either.
//!
//! Which style wins is not worked out: every link an element *could* follow counts.
//!
//! The texts of a file are read once, and how many links are followed is limited too: a file
//! made for it could keep the walk busy for hours otherwise.

use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use resvg::usvg::roxmltree::{Document, Node, NodeId};

use super::svg::SvgLimits;

const XLINK: &str = "http://www.w3.org/1999/xlink";

/// How many links are followed at most, counting one again for every element that has it. That is
/// 40 for each element of the largest template.
const MAX_LINKS: usize = 2_000_000;

/// What an element stands for with everything it copies and links to.
#[derive(Debug, Clone, Copy)]
struct Weight {
    /// Counting what every `<use>` copies.
    elements: u64,
    /// The longest way down, counting elements, `<use>` and links.
    depth: u32,
}

/// Where a link of an element is followed from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Reach {
    /// The element itself: its clip path, mask or filter.
    Own,
    /// Anything inside the element: a fill, a stroke and markers are passed on.
    Inside,
}

/// A link to an element.
type Link<'a, 'input> = (Reach, Node<'a, 'input>);

/// Every element with an id. `<use>` goes to the first one of a name, other links to the last one
/// the reader knows, so those are followed to all of them.
#[derive(Default)]
struct Ids<'a, 'input> {
    /// By the length of the id, then by the id: a long text that is none is not compared with any.
    nodes: HashMap<usize, HashMap<&'a str, Vec<Node<'a, 'input>>>>,
}

impl<'a, 'input> Ids<'a, 'input> {
    fn add(&mut self, id: &'a str, node: Node<'a, 'input>) {
        let same_length = self.nodes.entry(id.len()).or_default();
        same_length.entry(id).or_default().push(node);
    }

    fn all(&self, id: &str) -> &[Node<'a, 'input>] {
        let found = self.nodes.get(&id.len()).and_then(|ids| ids.get(id));
        found.map_or(&[], Vec::as_slice)
    }

    /// The elements called `id` that draw something. A gradient is left out: it is colors, and
    /// links to nothing that is drawn.
    fn drawn<'s>(&'s self, id: &str) -> impl Iterator<Item = Node<'a, 'input>> + 's {
        let gradient =
            |node: &&Node| matches!(node.tag_name().name(), "linearGradient" | "radialGradient");
        self.all(id)
            .iter()
            .filter(move |node| !gradient(node))
            .copied()
    }

    /// The links of `found` that go to something drawn, each once.
    fn links<'s>(&self, found: impl Iterator<Item = (Reach, &'s str)>) -> Vec<Link<'a, 'input>> {
        let (mut names, mut seen) = (HashSet::new(), HashSet::new());
        let mut links = Vec::new();
        for (reach, id) in found {
            // A name that is there many times is looked up once.
            if !self.all(id).is_empty() && names.insert((reach, id)) {
                let new = self
                    .drawn(id)
                    .filter(|node| seen.insert((reach, node.id())));
                links.extend(new.map(|node| (reach, node)));
            }
        }
        links
    }
}

/// The links of the style sheets.
#[derive(Default)]
struct SheetLinks<'a, 'input> {
    /// Of each rule that has any.
    rules: Vec<Vec<Link<'a, 'input>>>,
    /// The rules by what an element must have for them to be about it: its class (`.name`), its
    /// id (`#name`), its tag (`name`), or nothing at all (empty).
    by_key: HashMap<String, Vec<usize>>,
}

struct Walk<'a, 'input> {
    limits: SvgLimits,
    by_id: Ids<'a, 'input>,
    sheets: SheetLinks<'a, 'input>,
    /// The ids of what an `<feImage>` draws.
    pictured: HashSet<&'a str>,
    /// Somewhere a property asks for the value of the element around it, so any can be passed on.
    inherits: bool,
    known: HashMap<NodeId, Weight>,
    /// The links of an element itself, once they were read.
    own: HashMap<NodeId, Rc<[Link<'a, 'input>]>>,
    /// How many more links are followed.
    links_left: usize,
    /// The elements the walk is in. Never more than the limit on depth.
    open: Vec<NodeId>,
}

/// Whether `document` stays within `limits` once every `<use>` is replaced by what it points to
/// and every link is followed. A link that leads back to itself does not.
pub fn is_within(document: &Document, limits: SvgLimits) -> bool {
    let mut by_id = Ids::default();
    let mut styles = Vec::new();
    let mut pictured = HashSet::new();
    for node in document.descendants().filter(Node::is_element) {
        for id in values_of(node, "id") {
            by_id.add(id, node);
        }
        match node.tag_name().name() {
            "style" => styles.push(node),
            "feImage" => pictured.extend(values_of(node, "href").filter_map(linked_element)),
            _ => {}
        }
    }
    let mut sheets = SheetLinks::default();
    for style in styles {
        let css: String = style.children().filter_map(|child| child.text()).collect();
        sheets.add(&css, &by_id);
    }
    let mut walk = Walk {
        limits,
        by_id,
        sheets,
        pictured,
        inherits: document.input_text().contains("inherit"),
        known: HashMap::new(),
        own: HashMap::new(),
        links_left: MAX_LINKS,
        open: Vec::new(),
    };
    // The document itself is the first level.
    walk.weigh(document.root_element(), 2).is_some()
}

impl<'a, 'input> Walk<'a, 'input> {
    /// What `node` stands for. `None` once that is over a limit, or when it leads back to
    /// itself. `depth` is the level `node` is on.
    fn weigh(&mut self, node: Node<'a, 'input>, depth: u32) -> Option<Weight> {
        if let Some(&known) = self.known.get(&node.id()) {
            return (depth - 1 + known.depth <= self.limits.max_depth).then_some(known);
        }
        if depth > self.limits.max_depth || self.open.contains(&node.id()) {
            return None;
        }
        self.open.push(node.id());
        let mut weight = Weight {
            elements: 1,
            depth: 1,
        };
        // What the element draws in its own place, each with how many levels further down it is.
        // The reader takes two for a `<use>`.
        let copied = (node.tag_name().name() == "use")
            .then(|| self.used_by(node))
            .flatten();
        let children = node.children().filter(Node::is_element);
        for (part, steps) in children
            .map(|child| (child, 1))
            .chain(copied.map(|target| (target, 2)))
        {
            let part = self.weigh(part, depth + steps)?;
            weight.elements = weight.elements.saturating_add(part.elements);
            weight.depth = weight.depth.max(steps + part.depth);
            if weight.elements > u64::from(self.limits.max_elements) {
                return None;
            }
        }
        // What it links to is drawn from here, or from the deepest element in it.
        let inside = weight.depth;
        for (reach, target) in self.links_of(node)? {
            let steps = match reach {
                Reach::Own => 1,
                Reach::Inside => inside,
            };
            let linked = self.weigh(target, depth + steps)?;
            weight.depth = weight.depth.max(steps + linked.depth);
        }
        self.open.pop();
        self.known.insert(node.id(), weight);
        Some(weight)
    }

    /// The element a `<use>` copies. An `href` without a prefix counts before an `xlink:href`.
    fn used_by(&self, node: Node<'a, 'input>) -> Option<Node<'a, 'input>> {
        let link = |namespace: Option<&str>| {
            node.attributes()
                .find(|attribute| attribute.name() == "href" && attribute.namespace() == namespace)
        };
        let href = link(None).or_else(|| link(Some(XLINK)))?.value();
        self.by_id.all(linked_element(href)?).first().copied()
    }

    /// Everything `node` could draw through a link. `None` when too many links were followed.
    fn links_of(&mut self, node: Node<'a, 'input>) -> Option<Vec<Link<'a, 'input>>> {
        let tag = node.tag_name().name();
        let mut links = self.own_links(node)?.to_vec();
        if matches!(tag, "pattern" | "filter" | "feImage") {
            let hrefs = values_of(node, "href").filter_map(linked_element);
            let reach = self.passed_on(Reach::Own);
            links.extend(self.by_id.links(hrefs.map(|id| (reach, id))));
        }
        // What is drawn through a link has the fill, the stroke and the markers of the elements
        // around it in the file, not of the element that links to it.
        let drawn_by_link = matches!(tag, "clipPath" | "mask" | "pattern" | "marker" | "filter")
            || values_of(node, "id").any(|id| self.pictured.contains(id));
        if drawn_by_link {
            for outer in node.ancestors().skip(1).filter(Node::is_element) {
                // The reader leaves out a pattern on itself.
                let is_passed_on =
                    |(reach, target): &&Link| *reach == Reach::Inside && *target != node;
                links.extend(self.own_links(outer)?.iter().filter(is_passed_on));
            }
        }
        Some(links)
    }

    fn passed_on(&self, reach: Reach) -> Reach {
        if self.inherits {
            Reach::Inside
        } else {
            reach
        }
    }

    /// The links in the attributes of `node` and in the style sheet rules that could be about it.
    /// `None` when too many links were followed.
    fn own_links(&mut self, node: Node<'a, 'input>) -> Option<Rc<[Link<'a, 'input>]>> {
        if let Some(own) = self.own.get(&node.id()) {
            let own = Rc::clone(own);
            self.links_left = self.links_left.checked_sub(own.len())?;
            return Some(own);
        }
        let in_attributes = node.attributes().flat_map(|attribute| {
            let is_style = attribute.name() == "style";
            let links = style_links(attribute.value());
            links.map(move |(reach, id)| match is_style {
                true => (reach, id),
                false => (reach_of(attribute.name()), id),
            })
        });
        let mut links = self.by_id.links(in_attributes);
        self.links_left = self.links_left.checked_sub(links.len())?;
        if !self.sheets.rules.is_empty() {
            let classes = values_of(node, "class").flat_map(str::split_whitespace);
            let keys: HashSet<String> = [String::new(), node.tag_name().name().to_string()]
                .into_iter()
                .chain(values_of(node, "id").map(|id| format!("#{id}")))
                .chain(classes.map(|class| format!(".{class}")))
                .collect();
            let rules = keys.iter().filter_map(|key| self.sheets.by_key.get(key));
            for rule in rules.flatten() {
                let rule = &self.sheets.rules[*rule];
                self.links_left = self.links_left.checked_sub(rule.len())?;
                links.extend(rule);
            }
        }
        links
            .iter_mut()
            .for_each(|link| link.0 = self.passed_on(link.0));
        let links: Rc<[Link]> = links.into();
        self.own.insert(node.id(), Rc::clone(&links));
        Some(links)
    }
}

/// The values of the attributes called `name`, whatever their prefix.
fn values_of<'a>(node: Node<'a, '_>, name: &'static str) -> impl Iterator<Item = &'a str> {
    node.attributes()
        .filter(move |attribute| attribute.name() == name)
        .map(|attribute| attribute.value())
}

/// The id in a link to an element of the same file: `#id`, with or without spaces around it.
fn linked_element(href: &str) -> Option<&str> {
    let id = href.trim_start().strip_prefix('#')?;
    id.split(' ').next().filter(|id| !id.is_empty())
}

fn reach_of(property: &str) -> Reach {
    match property {
        "clip-path" | "mask" | "filter" => Reach::Own,
        _ => Reach::Inside,
    }
}

/// Every `url(#id)` in `value`: where it starts, and the id.
fn urls_in(value: &str) -> impl Iterator<Item = (usize, &str)> {
    // Where the last id without quotes ends. One that begins before that ends there as well.
    let mut end = 0;
    value.match_indices("url(").filter_map(move |(at, start)| {
        let link = value[at + start.len()..].trim_start();
        match link.chars().next().filter(|first| "\"'".contains(*first)) {
            Some(quote) => {
                let id = link[1..].trim_start().strip_prefix('#')?;
                Some((at, id.split(quote).next()?.trim_end()))
            }
            None => {
                let id = link.strip_prefix('#')?;
                let from = value.len() - id.len();
                if end < from {
                    end = id
                        .find([' ', ')'])
                        .map_or(value.len(), |length| from + length);
                }
                Some((at, &value[from..end]))
            }
        }
    })
}

/// The links of a list of `property: value;`, each with the reach of its property.
fn style_links(style: &str) -> impl Iterator<Item = (Reach, &str)> {
    let mut last = 0;
    urls_in(style).map(move |(at, id)| {
        // Anything but the plain name of the property in front of the link is taken as passed on,
        // also another link.
        let before = &style[last..at];
        let start = match before.rfind([';', '{']) {
            Some(end) => Some(end + 1),
            None => (last == 0).then_some(0),
        };
        last = at + 1;
        let property = start.and_then(|start| before[start..].trim().strip_suffix(':'));
        (
            property.map_or(Reach::Inside, |name| reach_of(name.trim())),
            id,
        )
    })
}

impl<'a, 'input> SheetLinks<'a, 'input> {
    /// Adds the links of a style sheet. The CSS reader looks for braces without regard to strings
    /// once it meets something it cannot read. So its rules are only known where no brace is in a
    /// string, a comment or brackets; the links of any other sheet are taken to be on every
    /// element.
    fn add(&mut self, css: &str, by_id: &Ids<'a, 'input>) {
        let parts: Vec<&str> = css.split(['{', '}']).collect();
        if css.contains('\\') || !parts.iter().all(|part| is_closed(part)) {
            self.add_rule([String::new()].into(), by_id.links(style_links(css)));
            return;
        }
        // What is between braces belongs to the selectors right before it.
        for rule in parts.windows(2) {
            let links = by_id.links(style_links(rule[1]));
            if !links.is_empty() {
                let selectors = without_comments_before(rule[0]).split(',');
                self.add_rule(selectors.map(key_of).collect(), links);
            }
        }
    }

    fn add_rule(&mut self, keys: HashSet<String>, links: Vec<Link<'a, 'input>>) {
        if links.is_empty() {
            return;
        }
        for key in keys {
            self.by_key.entry(key).or_default().push(self.rules.len());
        }
        self.rules.push(links);
    }
}

/// Whether every string, comment and bracket that opens in `css` also ends in it.
fn is_closed(css: &str) -> bool {
    let mut rest = css;
    while let Some(at) = rest.find(['"', '\'', '(', '/']) {
        let (opening, end) = match &rest[at..] {
            mark if mark.starts_with("/*") => (2, "*/"),
            mark if mark.starts_with('/') => (1, ""),
            mark if mark.starts_with('(') => (1, ")"),
            mark => (1, &mark[..1]),
        };
        let inside = &rest[at + opening..];
        match inside.find(end) {
            Some(length) => rest = &inside[length + end.len()..],
            None => return false,
        }
    }
    true
}

fn without_comments_before(css: &str) -> &str {
    let mut rest = css.trim_start();
    while let Some((_, after)) = rest
        .strip_prefix("/*")
        .and_then(|comment| comment.split_once("*/"))
    {
        rest = after.trim_start();
    }
    rest
}

/// What an element must have for `selector` to be about it, as [`SheetLinks`] writes it: only
/// the last part of a selector is about the element itself.
fn key_of(selector: &str) -> String {
    let plain = selector
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c.is_ascii_whitespace() || "-_.#*>+".contains(c));
    if !plain {
        return String::new();
    }
    let last = selector
        .trim()
        .rsplit(|c: char| c.is_ascii_whitespace() || ">+".contains(c))
        .next()
        .unwrap_or_default();
    let name_from = |mark: char| {
        let name = last[last.find(mark)? + 1..].split(['.', '#']).next()?;
        Some(format!("{mark}{name}"))
    };
    name_from('.')
        .or_else(|| name_from('#'))
        .unwrap_or_else(|| last.trim_matches('*').to_string())
}

#[cfg(test)]
mod tests {
    use super::super::svg::{SvgImage, TEMPLATE_LIMITS, TOO_COMPLEX_MESSAGE};
    use super::{is_within, Document};

    /// A file in which `count` things link to each other in a row, the last one to a red square.
    type Chain = fn(count: usize) -> String;

    fn svg(body: &str) -> String {
        format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 4 4">{body}</svg>"##
        )
    }

    fn links(count: usize, link: impl Fn(usize, usize) -> String) -> String {
        (0..count).map(|index| link(index, index + 1)).collect()
    }

    const CHAINS: [(&str, Chain); 10] = [
        ("use", |count| {
            let chain = links(count, |at, next| {
                format!(r##"<g id="a{at}"><use href="#a{next}"/></g>"##)
            });
            svg(&format!(
                r##"{chain}<rect id="a{count}" width="2" height="2" fill="#f00"/>"##
            ))
        }),
        ("use with a space in the link", |count| {
            let chain = links(count, |at, next| {
                format!(r##"<g id="a{at}"><use xlink:href="#none" href=" #a{next} "/></g>"##)
            });
            svg(&format!(
                r##"{chain}<rect id="a{count}" width="2" height="2" fill="#f00"/>"##
            ))
        }),
        ("clip path", |count| {
            let chain = links(count, |at, next| {
                format!(
                    r##"<clipPath id="a{at}" clip-path="url(#a{next})"><rect width="4" height="4"/></clipPath>"##
                )
            });
            svg(&format!(
                r##"{chain}<clipPath id="a{count}"><rect width="2" height="2"/></clipPath>
                <rect width="4" height="4" fill="#f00" clip-path="url(#a0)"/>"##
            ))
        }),
        ("clip path behind another element of its name", |count| {
            let decoys = links(count, |at, _| format!(r##"<g id="a{at}"/>"##));
            let chain = links(count, |at, next| {
                format!(
                    r##"<clipPath id="a{at}" clip-path="url( '#a{next}' )"><rect width="4" height="4"/></clipPath>"##
                )
            });
            svg(&format!(
                r##"{decoys}{chain}<clipPath id="a{count}"><rect width="2" height="2"/></clipPath>
                <rect width="4" height="4" fill="#f00" clip-path="url(#a0)"/>"##
            ))
        }),
        ("mask in a style", |count| {
            let chain = links(count, |at, next| {
                format!(
                    r##"<mask id="a{at}" style="opacity:1; mask : url(#a{next})"><rect width="4" height="4" fill="#fff"/></mask>"##
                )
            });
            svg(&format!(
                r##"{chain}<mask id="a{count}"><rect width="4" height="4" fill="#fff"/></mask>
                <rect width="2" height="2" fill="#f00" mask="url(#a0)"/>"##
            ))
        }),
        ("clip path in a style sheet", |count| {
            let rules = links(count, |at, next| {
                format!(".c{at}, g > .d{at} {{ clip-path: url(#a{next}) }}\n")
            });
            let chain = links(count, |at, _| {
                format!(
                    r##"<clipPath id="a{at}" class="x c{at}"><rect width="4" height="4"/></clipPath>"##
                )
            });
            svg(&format!(
                r##"<style>/* made in a test */ {rules}</style>{chain}
                <clipPath id="a{count}"><rect width="2" height="2"/></clipPath>
                <rect width="4" height="4" fill="#f00" clip-path="url(#a0)"/>"##
            ))
        }),
        ("pattern", |count| {
            let chain = links(count, |at, next| {
                format!(
                    r##"<pattern id="a{at}" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="url(#a{next})"/></pattern>"##
                )
            });
            svg(&format!(
                r##"{chain}<pattern id="a{count}" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="2" height="2" fill="#f00"/></pattern>
                <rect width="4" height="4" fill="url(#a0)"/>"##
            ))
        }),
        ("pattern with the fill of the group around it", |count| {
            let chain = links(count, |at, next| {
                format!(
                    r##"<g fill="url(#a{next})"><pattern id="a{at}" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4"/></pattern></g>"##
                )
            });
            svg(&format!(
                r##"{chain}<pattern id="a{count}" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="2" height="2" fill="#f00"/></pattern>
                <rect width="4" height="4" fill="url(#a0)"/>"##
            ))
        }),
        ("marker", |count| {
            let chain = links(count, |at, next| {
                format!(
                    r##"<marker id="a{at}" overflow="visible"><path d="M0 0h1" stroke="#f00" style="marker-start:url(#a{next})"/></marker>"##
                )
            });
            svg(&format!(
                r##"{chain}<marker id="a{count}"><path d="M0 0h1" stroke="#f00"/></marker>
                <path d="M0 1h1" stroke="#f00" marker-start="url(#a0)"/>"##
            ))
        }),
        ("filter with a picture of an element", |count| {
            let chain = links(count, |at, next| {
                format!(
                    r##"<filter id="a{at}"><feImage href="#b{at}"/></filter><rect id="b{at}" width="2" height="2" fill="#f00" filter="url(#a{next})"/>"##
                )
            });
            svg(&format!(
                r##"<defs>{chain}<filter id="a{count}"><feOffset dx="0"/></filter></defs>
                <rect width="2" height="2" fill="#f00" filter="url(#a0)"/>"##
            ))
        }),
    ];

    /// Reads, measures and draws `text` on a thread with the stack of a worker of the app. A
    /// stack overflow there does not fail this test, it ends the whole test program.
    fn read(text: String) -> Result<(), String> {
        std::thread::Builder::new()
            .stack_size(2 * 1024 * 1024)
            .spawn(move || {
                let svg = SvgImage::parse(&text, TEMPLATE_LIMITS).map_err(|err| err.to_string())?;
                svg.drawn_bounds();
                svg.render_stretched(8, 8)
                    .map(drop)
                    .map_err(|err| err.to_string())
            })
            .expect("thread")
            .join()
            .expect("no panic")
    }

    #[test]
    fn a_long_chain_of_any_link_is_refused_and_one_within_the_limit_is_drawn() {
        let refused = Err(format!("parse error: {TOO_COMPLEX_MESSAGE}"));
        for (name, chain) in CHAINS {
            assert_eq!(read(chain(20_000)), refused, "{name}");
            // The longest chain that is read is not trivially short, and can be drawn.
            let longest = (1..64)
                .take_while(|count| read(chain(*count)).is_ok())
                .count();
            assert!((8..64).contains(&longest), "{name}: {longest}");
            assert_eq!(read(chain(longest + 1)), refused, "{name}");
        }
    }

    #[test]
    fn a_style_sheet_that_can_be_read_in_two_ways_hides_no_chain() {
        // The reader may take `.other` for a rule of its own or for text.
        for rule in [
            r##".c@{x:"} .other{";clip-path:url(#a&)}"##,
            r##".c@{! "}" .other{";y:z;clip-path:url(#a&)}"##,
            r##".c@{/*} .other{*/clip-path:url(#a&)}"##,
            r##".c@ ~ .other{clip-path:url(#a&)}"##,
            r##".c@[id='.other']{clip-path:url(#a&)}"##,
            r##".other,.c@/**/{clip-path:url(#a&)}"##,
            r##".c@{x:"\" ;y:";clip-path:url(#a&)}"##,
        ] {
            let count = 5_000;
            let rules = links(count, |at, next| {
                rule.replace('@', &at.to_string())
                    .replace('&', &next.to_string())
            });
            let chain = links(count, |at, _| {
                format!(
                    r##"<clipPath id="a{at}" class="c{at}"><rect width="4" height="4"/></clipPath>"##
                )
            });
            let text = svg(&format!(
                r##"<style>{rules}</style>{chain}<clipPath id="a{count}"><rect width="2" height="2"/></clipPath>
                <rect width="4" height="4" fill="#f00" clip-path="url(#a0)"/>"##
            ));
            assert_eq!(
                read(text),
                Err(format!("parse error: {TOO_COMPLEX_MESSAGE}")),
                "{rule}"
            );
        }
    }

    #[test]
    fn a_link_that_leads_back_to_itself_is_refused() {
        for body in [
            r##"<g id="a"><use href="#a"/></g>"##,
            r##"<clipPath id="a" clip-path="url(#b)"><rect width="4" height="4"/></clipPath>
                <clipPath id="b" clip-path="url(#a)"><rect width="4" height="4"/></clipPath>"##,
            r##"<pattern id="a" width="1" height="1"><rect width="4" height="4" fill="url(#a)"/></pattern>"##,
        ] {
            assert_eq!(
                read(svg(body)),
                Err(format!("parse error: {TOO_COMPLEX_MESSAGE}")),
                "{body}"
            );
        }
    }

    #[test]
    fn many_links_side_by_side_are_no_chain() {
        // As drawing programs write them: a clip path, a class and a rule for each part.
        let rules = links(400, |at, _| {
            format!(".c{at}{{fill:none}}.d{at}{{clip-path:url(#clip-{at});fill:url('#paint')}}")
        });
        let parts = links(400, |at, _| {
            format!(
                r##"<clipPath id="clip-{at}"><rect class="c{at}" width="4" height="4"/></clipPath>
                <g class="d{at}"><g mask="url(#soft)"><path d="M0 0h2v2z"/></g></g>"##
            )
        });
        let text = svg(&format!(
            r##"<defs><style>{rules}</style>
            <linearGradient id="base"><stop stop-color="#f00"/></linearGradient>
            <linearGradient id="paint" href="#base"/>
            <mask id="soft"><rect width="4" height="4" fill="url(#paint)"/></mask></defs>{parts}"##
        ));
        assert_eq!(read(text), Ok(()));

        // Groups in groups, each with a clip path of its own.
        let clips = links(20, |at, _| {
            format!(r##"<clipPath id="n{at}"><rect width="4" height="4"/></clipPath>"##)
        });
        let open = links(20, |at, _| format!(r##"<g clip-path="url(#n{at})">"##));
        let text = svg(&format!(
            r##"<defs>{clips}</defs>{open}<rect width="2" height="2" fill="#f00"/>{}"##,
            "</g>".repeat(20)
        ));
        assert_eq!(read(text), Ok(()));
    }

    #[test]
    fn a_file_made_to_keep_the_walk_busy_is_done_soon() {
        let rects = r##"<rect class="a"/>"##.repeat(20_000);
        let parts = links(20_000, |at, _| format!(r##"<clipPath id="c{at}"/>"##));
        let to_parts = links(20_000, |at, _| format!("clip-path:url(#c{at});"));
        let to_nothing = links(200_000, |at, _| format!("fill:url(#z{at});"));
        let gradient = r##"<linearGradient id="g"/>"##;
        let started = std::time::Instant::now();
        for (name, body, within) in [
            (
                "a sheet that is not read by rules, with links to nothing",
                format!(r##"<style>\{to_nothing}</style>{rects}"##),
                true,
            ),
            (
                "the same with one link many times",
                format!(
                    r##"{gradient}<style>\{}</style>{rects}"##,
                    "fill:url(#g);".repeat(200_000)
                ),
                true,
            ),
            (
                "links that do not end",
                format!("<style>a{{fill:{}</style>", "url(#".repeat(400_000)),
                true,
            ),
            (
                "many elements with many links each",
                format!("<style>.a{{{to_parts}}}</style>{parts}{rects}"),
                false,
            ),
        ] {
            let text = svg(&body);
            let document = Document::parse(&text).expect("svg");
            assert_eq!(is_within(&document, TEMPLATE_LIMITS), within, "{name}");
        }
        // It took many minutes when every element went through every link.
        assert!(started.elapsed().as_secs() < 60, "{:?}", started.elapsed());
    }
}
