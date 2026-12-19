import java.net.URI
import java.net.HttpURLConnection
import java.security.MessageDigest
import java.util.Properties

plugins {
    id("com.android.application") version "8.13.2"
}

val previewBundle = Properties().apply {
    file("src/main/mfe/internal-preview.properties").inputStream().use(::load)
}
val bundleUrl = previewBundle.getProperty("url")
val bundleSha256 = previewBundle.getProperty("sha256")
val bundledAssets = layout.buildDirectory.dir("generated/preview-mfe")

val bundleInternalPreviewUi by tasks.registering {
    inputs.property("url", bundleUrl)
    inputs.property("sha256", bundleSha256)
    outputs.dir(bundledAssets)
    doLast {
        val uri = URI.create(bundleUrl)
        require(uri.scheme == "https" && uri.host == "cloudflare-mfe-module-registry-service.suncoast.systems"
            && uri.path.matches(Regex("/assets/modules/preview/mfe-internal-operations/sha-[0-9a-f]{12}/bundle\\.js")))
        val request = uri.toURL().openConnection() as HttpURLConnection
        request.instanceFollowRedirects = false
        request.connectTimeout = 10_000
        request.readTimeout = 20_000
        val maximumBytes = 8 * 1024 * 1024
        val bundle = try {
            check(request.responseCode == 200) { "The pinned Internal Preview bundle is unavailable" }
            request.inputStream.use { it.readNBytes(maximumBytes + 1) }
        } finally {
            request.disconnect()
        }
        check(bundle.size in 1..maximumBytes) { "Invalid Internal Preview bundle length" }
        val digest = MessageDigest.getInstance("SHA-256").digest(bundle).joinToString("") { "%02x".format(it) }
        check(digest == bundleSha256) { "The Internal Preview bundle checksum differs from its release profile" }
        val directory = bundledAssets.get().asFile
        directory.mkdirs()
        directory.resolve("internal-operations.js").writeBytes(bundle)
    }
}

android {
    namespace = "systems.suncoast.internalpreview"
    compileSdk = 36

    defaultConfig {
        applicationId = "systems.suncoast.internal.preview"
        minSdk = 24
        targetSdk = 36
        val runNumber = providers.environmentVariable("GITHUB_RUN_NUMBER").orElse("0").get().toInt()
        val runAttempt = providers.environmentVariable("GITHUB_RUN_ATTEMPT").orElse("1").get().toInt()
        require(runNumber in 0..20_000_000 && runAttempt in 1..99)
        versionCode = runNumber * 100 + runAttempt
        versionName = "0.1.0-preview"
        buildConfigField("String", "INTERNAL_MFE_URL", "\"$bundleUrl\"")
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    sourceSets.named("main") { assets.srcDir(bundledAssets) }
}

tasks.named("preBuild") { dependsOn(bundleInternalPreviewUi) }

dependencies {
    implementation("androidx.activity:activity:1.10.1")
    implementation(project(":reply"))
    testImplementation("junit:junit:4.13.2")
}
