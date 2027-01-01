import java.security.KeyStore

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "eu.yuzuru.shinka"
    compileSdk = 36
    ndkVersion = flutter.ndkVersion

    compileOptions {
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "eu.yuzuru.shinka"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (System.getenv("SHINKA_KEYSTORE") != null) create("production") {
            val path = file(System.getenv("SHINKA_KEYSTORE"))
            val password = requireNotNull(System.getenv("SHINKA_STORE_PASSWORD")) {
                "SHINKA_STORE_PASSWORD is required when SHINKA_KEYSTORE is set"
            }
            val store = KeyStore.getInstance(path, password.toCharArray())
            val aliases = store.aliases().toList().filter {
                store.entryInstanceOf(it, KeyStore.PrivateKeyEntry::class.java)
            }
            require(aliases.size == 1) { "Expected exactly one private signing key" }
            storeFile = path
            storePassword = password
            keyAlias = aliases.single()
            keyPassword = password
        }
    }
    buildTypes {
        release {
            if (System.getenv("SHINKA_KEYSTORE") != null) signingConfig = signingConfigs.getByName("production")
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
dependencies { coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5") }
