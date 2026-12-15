// Garden Views
// Page compositions built with Lit web components

// Base class
export { GardenView } from './GardenView.js';

// Ground (the colour the application sits on)
export { applyStoredGround, setGround, storedGround } from './lib/ground.js';
export type { Ground } from './lib/ground.js';

// Layouts
export { GardenAppShell } from './layouts/garden-app-shell.js';
export type { Route } from './layouts/garden-app-shell.js';

// Pages
export { GardenHomePage } from './pages/garden-home-page.js';
export { GardenChannelPage } from './pages/garden-channel-page.js';
export { GardenBlockPage } from './pages/garden-block-page.js';
export { GardenTimelinePage } from './pages/garden-timeline-page.js';
export type { TimelineView, TimelinePeriod } from './pages/garden-timeline-page.js';
