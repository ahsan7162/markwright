import { afterEach } from "vitest";
import { forgetPlaces } from "../opener/place";
// bb's own components, such as its icons, work only where bb's runtime is.
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";

installTestPluginRuntime();

// jsdom has none.
if (typeof window !== "undefined") window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;

// Each test opens its files as if for the first time.
afterEach(() => forgetPlaces());
