import { useEffect, useReducer, type ComponentType } from "react";

export type LazyPanel<Props extends object> = ComponentType<Props> & {
  /** Reads the panel's code. Resolves to `false` when that failed; the next call tries again. */
  preload: () => Promise<boolean>;
};

/**
 * A panel whose code is a separate file. Unlike `React.lazy`, a preloaded panel renders at once:
 * there is no fallback frame when the user opens it.
 */
export function lazyPanel<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
): LazyPanel<Props> {
  let Panel: ComponentType<Props> | null = null;
  let loading: Promise<boolean> | null = null;

  const preload = (): Promise<boolean> => {
    loading ??= load().then(
      (component) => {
        Panel = component;
        return true;
      },
      (error: unknown) => {
        console.error("[TM2] a panel could not be loaded", error);
        loading = null;
        return false;
      },
    );
    return loading;
  };

  function LazyPanelHost(props: Props) {
    const [, rerender] = useReducer((count: number) => count + 1, 0);
    useEffect(() => {
      if (Panel) {
        return;
      }
      let mounted = true;
      void preload().then((loaded) => {
        if (mounted && loaded) {
          rerender();
        }
      });
      return () => {
        mounted = false;
      };
    }, []);
    return Panel ? <Panel {...props} /> : null;
  }

  return Object.assign(LazyPanelHost, { preload });
}
