pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google(); mavenCentral()
        maven("https://maven.mozilla.org/maven2") { content { includeGroupByRegex("org\\.mozilla.*") } }
    }
}
rootProject.name = "rapid-android"
include(":app")
// OneDrive locks files while it uploads them, so build output stays outside the project folder.
System.getenv("LOCALAPPDATA")?.let { base -> gradle.beforeProject { layout.buildDirectory.set(File(base, "RapidAndroidBuild/${if (path == ":") "root" else name}")) } }
