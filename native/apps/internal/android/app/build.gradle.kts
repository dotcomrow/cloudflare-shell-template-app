plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "systems.suncoast.internal.preview"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = providers.environmentVariable("SUNCOAST_ANDROID_PACKAGE_ID")
            .getOrElse("systems.suncoast.internal.preview")
        manifestPlaceholders["suncoastAppLabel"] = providers.environmentVariable("SUNCOAST_DISPLAY_NAME")
            .getOrElse("Suncoast Internal Preview")
        manifestPlaceholders["suncoastAppHost"] = providers.environmentVariable("SUNCOAST_APP_HOST")
            .getOrElse("internal-preview.suncoast.systems")
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    buildTypes {
        release {
            if (providers.environmentVariable("SUNCOAST_FLUTTER_SIDELOAD").orNull == "yes") {
                applicationIdSuffix = ".flutterpilot"
                manifestPlaceholders["suncoastAppLabel"] = "Suncoast Flutter Preview"
            }
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
