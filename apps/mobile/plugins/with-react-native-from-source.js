/**
 * Expo config plugin: Android builds React Native's own library (ReactAndroid) from node_modules instead of taking
 * the prebuilt one from Maven, so the fixes in patches/react-native@0.88.0.patch reach the app. Without it the
 * patch only changes source files the build never reads. Hermes stays prebuilt: only `react-android` is swapped, and
 * the same patch points ReactAndroid at the Hermes the app ships instead of its own Hermes source build.
 * The way React Native documents it: https://reactnative.dev/contributing/how-to-build-from-source
 */
const { withSettingsGradle } = require("expo/config-plugins");

const MARK = "// agentes: React Native's Android library built from source";

const FROM_SOURCE = `
${MARK} (patches/react-native@0.88.0.patch)
def reactNativeDir = new File(
  providers.exec {
    workingDir(rootDir)
    commandLine("node", "--print", "require.resolve('react-native/package.json')")
  }.standardOutput.asText.get().trim()
).getParentFile()
includeBuild(reactNativeDir) {
  dependencySubstitution {
    substitute(module("com.facebook.react:react-android")).using(project(":packages:react-native:ReactAndroid"))
    substitute(module("com.facebook.react:react-native")).using(project(":packages:react-native:ReactAndroid"))
  }
}
`;

/** The template's settings.gradle with React Native's library swapped for its source. */
function withReactNativeFromSource(settings) {
  if (settings.includes(MARK)) return settings;
  if (!/rootProject\.name\s*=/.test(settings)) {
    throw new Error("with-react-native-from-source: no `rootProject.name` in settings.gradle");
  }
  return `${settings.trimEnd()}\n${FROM_SOURCE}`;
}

module.exports = (config) =>
  withSettingsGradle(config, (cfg) => {
    if (cfg.modResults.language !== "groovy") {
      throw new Error("with-react-native-from-source: expected a Groovy settings.gradle");
    }
    cfg.modResults.contents = withReactNativeFromSource(cfg.modResults.contents);
    return cfg;
  });

module.exports.withReactNativeFromSource = withReactNativeFromSource;
