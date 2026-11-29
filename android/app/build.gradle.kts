plugins { id("com.android.application") }

android {
  namespace = "ru.nuklon.app"
  compileSdk = 36

  defaultConfig {
    applicationId = "ru.nuklon.app"
    minSdk = 24
    targetSdk = 36
    versionCode = 2
    versionName = "0.2.0"
  }

  buildTypes {
    release {
      isMinifyEnabled = false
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
