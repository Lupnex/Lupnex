// Release enxuto: minificação/shrink de recursos e splits por ABI.
// Assinatura de release NÃO é inventada aqui: sem keystore do Felipe, o
// build release usa a chave de debug do template (não publicável em loja).
const { withGradleProperties, withAppBuildGradle } = require('expo/config-plugins');

function withReleaseBuild(config) {
  config = withGradleProperties(config, (cfg) => {
    const props = {
      'android.enableMinifyInReleaseBuilds': 'true',
      'android.enableShrinkResourcesInReleaseBuilds': 'true',
      'android.enablePngCrunchInReleaseBuilds': 'true',
    };
    for (const [key, value] of Object.entries(props)) {
      const existing = cfg.modResults.find((item) => item.type === 'property' && item.key === key);
      if (existing) existing.value = value;
      else cfg.modResults.push({ type: 'property', key, value });
    }
    return cfg;
  });
  config = withAppBuildGradle(config, (cfg) => {
    if (!cfg.modResults.contents.includes('lupnex-abi-splits')) {
      cfg.modResults.contents = cfg.modResults.contents.replace(
        /android\s*\{/,
        `android {
    // lupnex-abi-splits: APK por ABI (arm64/arm/x86_64) + universal
    splits {
        abi {
            enable true
            reset()
            include "armeabi-v7a", "arm64-v8a", "x86_64"
            universalApk true
        }
    }`,
      );
    }
    return cfg;
  });
  return config;
}

module.exports = withReleaseBuild;
