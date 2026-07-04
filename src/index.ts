import type { API } from 'homebridge';

import { PLATFORM_NAME } from './settings';
import { HoymilesPlatform } from './platform';

/** Homebridge entry point — registers the dynamic platform. */
export = (api: API): void => {
  api.registerPlatform(PLATFORM_NAME, HoymilesPlatform);
};
