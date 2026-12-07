import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/**
 * 正式签名（2026-12-06）：密钥不进仓库，路径/口令只从 `local.properties`（gitignored）
 * 或同名环境变量读取；没有配置时 release 保持未签名，构建不会因此失败。
 *   VELA_KEYSTORE / VELA_KEYSTORE_PASSWORD / VELA_KEY_ALIAS / VELA_KEY_PASSWORD
 */
val localProps = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
fun signingValue(name: String): String? = localProps.getProperty(name) ?: System.getenv(name)
val releaseStore = signingValue("VELA_KEYSTORE")?.let { file(it) }?.takeIf { it.exists() }

android {
    namespace = "com.horosmith.host"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.horosmith.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 210
        versionName = "2.1.0"
    }

    signingConfigs {
        if (releaseStore != null) {
            create("release") {
                storeFile = releaseStore
                storePassword = signingValue("VELA_KEYSTORE_PASSWORD")
                keyAlias = signingValue("VELA_KEY_ALIAS")
                keyPassword = signingValue("VELA_KEY_PASSWORD")
                // 2.1.0：三套签名方案全部显式打开。
                // AGP 默认会按 minSdk 决定是否写 v1（jar 签名），v2/v3 也随版本策略变化；
                // 这里写死 v1 + v2 + v3，保证同一个 APK 在 Android 8–15 与各家安装器上都能验签。
                // （v4 是安装器侧增量校验用的独立 .idsig 文件，不写进 APK，故不启用。）
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfigs.findByName("release")?.let { signingConfig = it }
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    // 只用于 WebViewAssetLoader（本壳唯一第三方依赖）
    implementation("androidx.webkit:webkit:1.12.1")
}

/**
 * 前端资产自动同步（2026-12 可复建性修复）。
 *
 * `app-web/dist` 不入库、`android-host/src/main/assets/app` 也不入库：APK 里的前端必须由构建自己产生。
 * 以前这一步写在文档里（`cp -r app-web/dist/. android-host/src/main/assets/app/`），忘了复制就会打出
 * 「能装但白屏」的空壳。现在挂到 `preBuild`：
 *   1) dist 存在 → `Sync` 到 assets/app（顺带清掉上一次的残留文件）；
 *   2) dist 不在但 assets/app 里已有 index.html → 跳过（沿用已复制好的资产，适合离线/临时目录构建）；
 *   3) 两者都没有 → 构建失败，并给出可直接执行的下一步。
 */
val webDist = rootProject.layout.projectDirectory.dir("app-web/dist")
val webAssets = layout.projectDirectory.dir("src/main/assets/app")

val syncWebAssets by tasks.registering(Sync::class) {
    group = "build"
    description = "把 app-web/dist 同步进 android-host/src/main/assets/app"
    from(webDist)
    into(webAssets)
    onlyIf("app-web/dist 存在时同步") { webDist.asFile.isDirectory }
}

val ensureWebAssets by tasks.registering {
    group = "build"
    description = "确认 assets/app 里有 Web 资产，缺失时给出可读错误而不是打出空壳 APK"
    dependsOn(syncWebAssets)
    doLast {
        val index = webAssets.file("index.html").asFile
        if (!index.isFile) {
            throw GradleException(
                "Missing web assets: android-host/src/main/assets/app/index.html (and app-web/dist is absent).\n" +
                    "缺少 Web 资产：先执行 `cd app-web && npm ci && npm run build`，再重新构建；\n" +
                    "Gradle 会自动把 dist/ 同步进 android-host/src/main/assets/app/。"
            )
        }
    }
}

tasks.named("preBuild") { dependsOn(ensureWebAssets) }
