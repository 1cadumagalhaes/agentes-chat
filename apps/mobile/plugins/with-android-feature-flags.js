/**
 * Expo config plugin: React Native feature flags for the Android app, set in MainApplication.
 *
 * - `enablePreparedTextLayout`: a message's text is laid out once, when React Native measures it, and the same
 *   layout is drawn, instead of measuring it and laying it out again in the view. `preparedTextCacheSize` keeps
 *   1000 of those layouts (200 by default), so the texts of a long conversation scrolled back and forth are not laid
 *   out again.
 *
 * React Native's own loader (`loadReactNative`, through `DefaultNewArchitectureEntryPoint.load()`) sets the flags of
 * the release level and refuses a second `override`, so the app's flags replace them right after it, while nothing
 * has read a flag yet: `dangerouslyForceOverride` swaps them in and returns the names of any flag read before (logged,
 * none expected). They are set only for the stable release level, which keeps every other flag at its stable value
 * (the stable level overrides nothing); the canary and experimental levels keep theirs untouched.
 */
const { withMainApplication } = require("expo/config-plugins");

const MARK = "// agentes: React Native feature flags (plugins/with-android-feature-flags.js)";

/** The flags this app changes, with their Kotlin return type and value. */
const FLAGS = [
  { name: "enablePreparedTextLayout", type: "Boolean", value: "true" },
  { name: "preparedTextCacheSize", type: "Double", value: "1000.0" },
];

const IMPORTS = [
  "android.util.Log",
  "com.facebook.react.internal.featureflags.ReactNativeFeatureFlags",
  "com.facebook.react.internal.featureflags.ReactNativeNewArchitectureFeatureFlagsDefaults",
];

function overrideBlock(indent) {
  const inner = `${indent}  `;
  const flags = FLAGS.map((f) => `${inner}    override fun ${f.name}(): ${f.type} = ${f.value}`).join("\n");
  return [
    `${indent}${MARK}`,
    `${indent}if (DefaultNewArchitectureEntryPoint.releaseLevel == ReleaseLevel.STABLE) {`,
    `${inner}ReactNativeFeatureFlags.dangerouslyForceOverride(`,
    `${inner}  object : ReactNativeNewArchitectureFeatureFlagsDefaults() {`,
    flags,
    `${inner}  },`,
    `${inner})?.let { Log.w("ReactNativeFeatureFlags", "Read before the app set its flags: $it") }`,
    `${indent}}`,
  ].join("\n");
}

/** Expo's MainApplication.kt with the app's flags set right after React Native loads. */
function withFeatureFlags(source) {
  if (source.includes(MARK)) return source;
  const load = /^([ \t]*)loadReactNative\(this\)[ \t]*$/m;
  const match = source.match(load);
  if (!match) throw new Error("with-android-feature-flags: `loadReactNative(this)` wasn't found in MainApplication");
  for (const needed of ["DefaultNewArchitectureEntryPoint", "ReleaseLevel"]) {
    if (!new RegExp(`^import [\\w.]+\\.${needed}$`, "m").test(source)) {
      throw new Error(`with-android-feature-flags: MainApplication doesn't import ${needed}`);
    }
  }
  let out = source.replace(load, (line) => `${line}\n${overrideBlock(match[1])}`);
  const missing = IMPORTS.filter((name) => !new RegExp(`^import ${name.replace(/\./g, "\\.")}$`, "m").test(out));
  if (missing.length > 0) {
    const pkg = /^package [\w.]+[ \t]*$/m;
    if (!pkg.test(out)) throw new Error("with-android-feature-flags: MainApplication has no package line");
    out = out.replace(pkg, (line) => `${line}\n\n${missing.map((name) => `import ${name}`).join("\n")}`);
  }
  return out;
}

module.exports = (config) =>
  withMainApplication(config, (cfg) => {
    if (cfg.modResults.language !== "kt") {
      throw new Error("with-android-feature-flags: expected a Kotlin MainApplication");
    }
    cfg.modResults.contents = withFeatureFlags(cfg.modResults.contents);
    return cfg;
  });

module.exports.FLAGS = FLAGS;
module.exports.withFeatureFlags = withFeatureFlags;
