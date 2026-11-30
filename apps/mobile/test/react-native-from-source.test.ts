import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

// The config plugin is plain CommonJS (expo prebuild loads it); only its pure part is tested here.
const { withReactNativeFromSource } = require("../plugins/with-react-native-from-source") as {
  withReactNativeFromSource: (settings: string) => string;
};

/** The end of Expo's android/settings.gradle template, where the plugin adds its block. */
const TEMPLATE = `plugins {
  id("com.facebook.react.settings")
  id("expo-autolinking-settings")
}
expoAutolinking.useExpoModules()

rootProject.name = 'agentes'

include ':app'
includeBuild(expoAutolinking.reactNativeGradlePlugin)
`;

describe("React Native's Android library from source", () => {
  test("swaps react-android for the source in node_modules and leaves Hermes prebuilt", () => {
    const out = withReactNativeFromSource(TEMPLATE);
    expect(out.startsWith(TEMPLATE.trimEnd())).toBe(true);
    expect(out).toContain("require.resolve('react-native/package.json')");
    expect(out).toContain(
      'substitute(module("com.facebook.react:react-android")).using(project(":packages:react-native:ReactAndroid"))',
    );
    expect(out).not.toContain("hermes");
  });

  test("runs twice without adding twice", () => {
    const once = withReactNativeFromSource(TEMPLATE);
    expect(withReactNativeFromSource(once)).toBe(once);
  });

  test("refuses a settings.gradle it doesn't recognize", () => {
    expect(() => withReactNativeFromSource("include ':app'")).toThrow("rootProject.name");
  });

  test("the patch it exists for is applied to the installed React Native", () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, "../../../package.json"), "utf8"));
    const rn = JSON.parse(readFileSync(join(__dirname, "../package.json"), "utf8")).dependencies["react-native"];
    expect(pkg.patchedDependencies[`react-native@${rn}`]).toBe(`patches/react-native@${rn}.patch`);
    const reactNative = dirname(require.resolve("react-native/package.json"));
    const mounting = readFileSync(
      join(reactNative, "ReactAndroid/src/main/java/com/facebook/react/fabric/mounting/SurfaceMountingManager.kt"),
      "utf8",
    );
    expect(mounting).toContain("currParentView.endViewTransition(view)");
  });

  test("ReactAndroid links the prebuilt Hermes instead of compiling it", () => {
    const reactNative = dirname(require.resolve("react-native/package.json"));
    const gradle = readFileSync(join(reactNative, "ReactAndroid/build.gradle.kts"), "utf8");
    expect(gradle).not.toContain('compileOnly(project(":packages:react-native:ReactAndroid:hermes-engine"))');
    expect(gradle).toContain('"com.facebook.hermes:hermes-android:"');
    // The version it reads is the one the app's Gradle plugin resolves for hermes-android.
    const versions = readFileSync(join(reactNative, "sdks/hermes-engine/version.properties"), "utf8");
    expect(versions).toMatch(/^HERMES_VERSION_NAME=\S+/m);
  });
});
