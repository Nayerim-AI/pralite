const { withMainActivity } = require("expo/config-plugins");
const { mergeContents } = require("@expo/config-plugins/build/utils/generateCode");

/**
 * Tablet (lebar terkecil ≥ 600dp) boleh diputar, HP tetap tegak.
 * `orientation` di app.json berlaku untuk semua ukuran layar, jadi kuncinya dipasang saat aplikasi dibuka.
 */
module.exports = (config) =>
  withMainActivity(config, (mod) => {
    mod.modResults.contents = mergeContents({
      tag: "phone-portrait",
      src: mod.modResults.contents,
      newSrc: [
        "    if (resources.configuration.smallestScreenWidthDp < 600) {",
        "      requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT",
        "    }",
      ].join("\n"),
      anchor: /super\.onCreate\(/, // tidak ketemu → prebuild gagal, bukan diam-diam terlewat
      offset: 1,
      comment: "//",
    }).contents;
    return mod;
  });
