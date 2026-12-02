plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.bora.budget"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.bora.budget"
        minSdk = 26
        targetSdk = 35
        versionCode = 6
        versionName = "6.0"
        // Clé secrète des codes Premium : vient du secret GitHub HVN_PREMIUM_SECRET, jamais écrite dans le dépôt.
        val premiumSecret = (System.getenv("HVN_PREMIUM_SECRET") ?: "").replace("\"", "").replace("\\", "")
        buildConfigField("String", "PREMIUM_SECRET", "\"$premiumSecret\"")
    }
    buildFeatures { buildConfig = true }
    signingConfigs {
        // Clé de TEST (publique, dans le dépôt) : la même à chaque compilation,
        // pour que chaque nouvel APK s'installe par-dessus l'ancien sans perdre les données.
        getByName("debug") {
            storeFile = file("hvn-test.keystore")
            storePassword = "hvntest123"
            keyAlias = "hvn"
            keyPassword = "hvntest123"
        }
        // Clé PLAY STORE : jamais dans le dépôt, fournie par les secrets GitHub (voir PLAY-STORE.md).
        create("release") {
            System.getenv("HVN_KEYSTORE_FILE")?.let { ks ->
                storeFile = file(ks)
                storePassword = System.getenv("HVN_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("HVN_KEY_ALIAS")
                keyPassword = System.getenv("HVN_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            if (System.getenv("HVN_KEYSTORE_FILE") != null) signingConfig = signingConfigs.getByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
}
