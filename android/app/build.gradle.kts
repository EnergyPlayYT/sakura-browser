plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Eine Versionsnummer für beide Apps: kommt aus desktop/package.json (z. B. 1.4.2 → versionCode 1040002).
// Platz für bis zu 9999 Zwischenversionen – 1.1.0 (1010000) ist so größer als 1.0.150 (früher 10150).
val sakuraVersion: String = Regex("\"version\"\\s*:\\s*\"([0-9.]+)\"")
    .find(rootProject.file("../desktop/package.json").readText())?.groupValues?.get(1) ?: "1.0.0"
val sakuraVersionCode: Int = sakuraVersion.split(".").map { it.toIntOrNull() ?: 0 }
    .let { (it.getOrElse(0) { 0 } * 1_000_000) + (it.getOrElse(1) { 0 } * 10_000) + it.getOrElse(2) { 0 } }

// Hintergrundbilder der Startseite liegen nur einmal im Repo (desktop/backgrounds) –
// beim Bauen werden sie als assets/backgrounds/ in die App kopiert.
val sakuraBgAssets: File = layout.buildDirectory.dir("generated/sakuraBackgrounds").get().asFile
val copyBackgrounds = tasks.register<Copy>("copySakuraBackgrounds") {
    from(rootProject.file("../desktop/backgrounds")) {
        include("*.jpg", "*.jpeg", "*.png", "*.webp", "*.JPG", "*.JPEG", "*.PNG", "*.WEBP")
    }
    into(File(sakuraBgAssets, "backgrounds"))
}
tasks.matching { it.name == "preBuild" }.configureEach { dependsOn(copyBackgrounds) }

android {
    namespace = "de.ali.sakura"
    compileSdk = 35

    defaultConfig {
        applicationId = "de.ali.sakura"
        minSdk = 26
        targetSdk = 35
        versionCode = sakuraVersionCode
        versionName = sakuraVersion
        // Beim Bauen auf GitHub: aus welchem Repo Updates kommen (leer = keine Update-Prüfung)
        buildConfigField("String", "UPDATE_REPO", "\"${System.getenv("GITHUB_REPOSITORY") ?: ""}\"")
    }

    buildFeatures { buildConfig = true }

    signingConfigs {
        // Für Updates muss jede Version mit demselben Schlüssel signiert sein (siehe LIESMICH.md)
        create("release") {
            val ks = System.getenv("SAKURA_KEYSTORE")
            if (ks != null) {
                storeFile = file(ks)
                storePassword = System.getenv("SAKURA_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("SAKURA_KEY_ALIAS")
                keyPassword = System.getenv("SAKURA_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (System.getenv("SAKURA_KEYSTORE") != null) signingConfigs.getByName("release")
            else signingConfigs.getByName("debug") // lokal zum Testen
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    sourceSets.getByName("main").assets.srcDir(sakuraBgAssets)
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    // QR-Code scannen (Sync-Code vom PC) – Googles Scanner, braucht keine Kamera-Berechtigung für Sakura
    implementation("com.google.android.gms:play-services-code-scanner:16.1.0")
    // Der Scanner bringt eine alte Fragment-Version mit – aktuelle erzwingen (sonst bricht die Prüfung beim Bauen ab)
    implementation("androidx.fragment:fragment-ktx:1.8.5")
}
