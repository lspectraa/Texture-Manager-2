import com.spectra.texturemanager2.kotlin.TauriDevCli

buildscript {
    repositories {
        google()
        mavenCentral()
    }
    dependencies {
        classpath("com.android.tools.build:gradle:8.13.2")
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:1.9.25")
    }
}

allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

tasks.register("clean").configure {
    delete("build")
}

tasks.register("waitForTauriDevCli") {
    group = "tauri"
    description = "Block until Tauri Android dev CLI IPC is reachable (run after startTauriDevServer)"
    mustRunAfter("startTauriDevServer")
    doLast {
        val deadline = System.currentTimeMillis() + 180_000
        while (System.currentTimeMillis() < deadline) {
            if (TauriDevCli.isReachable(rootProject.projectDir)) {
                logger.lifecycle(
                    "Tauri dev CLI ready at ${TauriDevCli.optionsServerFile(rootProject.projectDir)}",
                )
                return@doLast
            }
            Thread.sleep(2000)
        }
        throw GradleException(
            "Timed out waiting for Tauri Android dev CLI. " +
                "Run startTauriDevServer first and wait for Vite on port 1420.",
        )
    }
}

tasks.register("startTauriDevServer") {
    group = "tauri"
    description = "Open Tauri Android dev CLI in a separate terminal (keep that window open while developing)"
    doLast {
        val launcher = rootProject.projectDir.resolve("scripts/launch-tauri-dev-cli-window.cmd")
        if (!launcher.exists()) {
            throw GradleException("Missing dev CLI launcher: ${launcher.absolutePath}")
        }
        if (System.getProperty("os.name").lowercase().contains("windows")) {
            exec {
                commandLine("cmd", "/c", launcher.absolutePath)
            }
        } else {
            val script = rootProject.projectDir.resolve("scripts/start-tauri-cli-for-studio.sh")
            exec {
                workingDir = rootProject.projectDir
                commandLine("bash", script.absolutePath)
            }
        }
    }
}

