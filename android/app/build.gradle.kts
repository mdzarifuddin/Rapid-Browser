import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}
// The signing key stays on this PC, outside the project. Without it the build is signed with the debug key.
val key = Properties().apply { File(System.getProperty("user.home"), ".rapid-android/key.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) } }

// The same version as the Windows app, from package.json, so one release carries both.
val appVersion = Regex("\"version\"\\s*:\\s*\"(\\d+\\.\\d+\\.\\d+)\"").find(rootDir.resolve("../package.json").readText())!!.groupValues[1]

// -Pemulator builds for the emulator on a PC instead of for phones.
val abi = if (project.hasProperty("emulator")) "x86_64" else "arm64-v8a"

android {
    namespace = "com.rapid.browser"
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    defaultConfig {
        applicationId = "com.rapid.browser"
        minSdk = 26
        targetSdk = 36
        versionCode = appVersion.split(".").map { it.toInt() }.let { (a, b, c) -> a * 10000 + b * 100 + c }
        versionName = appVersion
        ndk { abiFilters += abi }
    }
    signingConfigs { if (key.isNotEmpty()) create("own") { storeFile = File(key.getProperty("file")); storePassword = key.getProperty("password"); keyAlias = key.getProperty("alias"); keyPassword = key.getProperty("password") } }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "rules.pro")
            signingConfig = signingConfigs.findByName("own") ?: signingConfigs.getByName("debug")
        }
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17; isCoreLibraryDesugaringEnabled = true }
    // The video tool starts its programs from the native library folder, so they must be real files there.
    packaging { jniLibs { useLegacyPackaging = true }; resources { excludes += setOf("META-INF/{AL2.0,LGPL2.1}", "META-INF/DEPENDENCIES") } }
    lint { checkReleaseBuilds = false }
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")
    implementation("org.mozilla.geckoview:geckoview-$abi:162.0.20261214154921")
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.media:media:1.8.0")
    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    implementation("com.squareup.okhttp3:okhttp-dnsoverhttps:5.5.1")
    implementation("io.github.junkfood02.youtubedl-android:library:0.18.1")
    implementation("io.github.junkfood02.youtubedl-android:ffmpeg:0.18.1")
    implementation("info.guardianproject:tor-android:0.4.9.18.1")
    implementation("com.wireguard.android:tunnel:1.0.20260102")
}
