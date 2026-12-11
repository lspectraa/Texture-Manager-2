package com.spectra.texturemanager2.kotlin

import java.io.File
import java.net.InetSocketAddress
import java.net.Socket
import org.gradle.api.GradleException

/**
 * Tauri CLI 2.13 publishes the Android dev/build options server at
 * `gen/android/.tauri/cli-options-server.json` (see tauri-cli `write_options`).
 * The previous `%TEMP%/<identifier>-server-addr` file is not created anymore.
 */
object TauriDevCli {
    const val OPTIONS_SERVER_FILE: String = ".tauri/cli-options-server.json"

    private const val NOT_RUNNING_MESSAGE: String =
        "Tauri Android dev CLI is not running. " +
            "Run startTauriDevServer (or: npm run tauri -- android dev) and keep that window open, " +
            "then rebuild from Android Studio. " +
            "For the x86 emulator: Build Variants -> x86_64Debug (not arm64Debug or universalDebug)."

    private val ADDR_IN_JSON: Regex = Regex(""""addr"\s*:\s*"([^"]+)"""")

    fun optionsServerFile(androidProjectDir: File): File =
        File(androidProjectDir, OPTIONS_SERVER_FILE)

    fun isReachable(androidProjectDir: File, timeoutMs: Int = 2000): Boolean {
        val endpoint = readEndpoint(optionsServerFile(androidProjectDir)) ?: return false
        return canConnect(endpoint, timeoutMs)
    }

    fun assertRunning(androidProjectDir: File) {
        val file = optionsServerFile(androidProjectDir)
        if (!file.isFile) {
            throw missingCli(null)
        }
        val endpoint = readEndpoint(file)
            ?: throw missingCli("Could not read Tauri dev CLI options at ${file.absolutePath}.")
        if (!canConnect(endpoint, 2000)) {
            throw missingCli("Could not connect to Tauri dev CLI at ${endpoint.display}.")
        }
    }

    private data class Endpoint(val host: String, val port: Int, val display: String)

    private fun readEndpoint(file: File): Endpoint? {
        val text = try {
            file.readText()
        } catch (_: Exception) {
            return null
        }
        val raw = ADDR_IN_JSON.find(text)?.groupValues?.get(1)?.trim().orEmpty()
        if (raw.isEmpty()) {
            return null
        }
        return parseEndpoint(raw)
    }

    private fun parseEndpoint(raw: String): Endpoint? {
        if (raw.startsWith("[")) {
            val end = raw.indexOf(']')
            if (end <= 1 || end + 2 > raw.length || raw[end + 1] != ':') {
                return null
            }
            val host = raw.substring(1, end)
            val port = raw.substring(end + 2).toIntOrNull() ?: return null
            return Endpoint(host, port, raw)
        }
        val colon = raw.lastIndexOf(':')
        if (colon <= 0 || colon == raw.lastIndex) {
            return null
        }
        val host = raw.substring(0, colon)
        val port = raw.substring(colon + 1).toIntOrNull() ?: return null
        return Endpoint(host, port, raw)
    }

    private fun canConnect(endpoint: Endpoint, timeoutMs: Int): Boolean {
        return try {
            Socket().use { socket ->
                socket.connect(InetSocketAddress(endpoint.host, endpoint.port), timeoutMs)
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun missingCli(detail: String?): GradleException {
        val prefix = detail?.let { "$it " } ?: ""
        return GradleException(prefix + NOT_RUNNING_MESSAGE)
    }
}
