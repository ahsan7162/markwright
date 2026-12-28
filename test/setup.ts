// bb's own components, such as its icons, work only where bb's runtime is.
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";

installTestPluginRuntime();

// jsdom has none.
if (typeof window !== "undefined") window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
