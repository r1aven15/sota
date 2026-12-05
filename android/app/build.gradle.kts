import java.util.Properties

plugins { id("com.android.application") }

val keyProps = Properties().apply {
  val f = rootProject.file("keystore.properties")
  if (f.exists()) f.inputStream().use { load(it) }
}
val hasKey = keyProps.getProperty("storeFile") != null

android {
  namespace = "ru.nuklon.app"
  compileSdk = 36

  defaultConfig {
    applicationId = "ru.nuklon.app"
    minSdk = 24
    targetSdk = 36
    versionCode = 12
    versionName = "0.3.0"
  }

  // Постоянный тестовый ключ, чтобы новые сборки ставились поверх старых.
  // Перед публикацией в магазин заменить на свой release-ключ.
  signingConfigs {
    if (hasKey) {
      create("nuklon") {
        storeFile = rootProject.file(keyProps.getProperty("storeFile"))
        storePassword = keyProps.getProperty("storePassword")
        keyAlias = keyProps.getProperty("keyAlias")
        keyPassword = keyProps.getProperty("keyPassword")
      }
    }
  }

  buildTypes {
    if (hasKey) {
      debug { signingConfig = signingConfigs.getByName("nuklon") }
    }
    release {
      isMinifyEnabled = false
      if (hasKey) signingConfig = signingConfigs.getByName("nuklon")
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
    }
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
}

dependencies {
  implementation("androidx.webkit:webkit:1.13.0")
}
