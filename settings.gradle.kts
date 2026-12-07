// HoroSmith 2.x：Android WebView 宿主（极薄壳）。
// 旧 Kotlin 1.0.x 工程已归档到 开发/archive/kotlin-2026-12/（只读，不入构建）。
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "horosmith"
include(":android-host")
