import { registerWebModule, NativeModule } from 'expo';

class LupnexNativeModule extends NativeModule<{}> {}

export default registerWebModule(LupnexNativeModule, 'LupnexNativeModule');
