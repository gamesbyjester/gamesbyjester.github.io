import { openDB } from './storage.js';
import { initRouterShell, navigate, showToast } from './ui/router.js';
import { registerMenuAndStatsScreens } from './ui/menuAndStats.js';
import { registerGrimScreen } from './ui/grimCanvas.js';
import { registerBagScreens } from './ui/bagUI.js';
import { registerNightScreen } from './ui/nightUI.js';
import { registerDayAndVoteScreens } from './ui/dayAndVoteUI.js';

async function bootstrap() {
  // Register offline Service Worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // Global error safety net so live games never silently freeze
  window.addEventListener('error', (e) => {
    console.error('App Error:', e.error || e.message);
    showToast(`Error: ${e.message || 'Unexpected error'}`, 3500);
  });
  window.addEventListener('unhandledrejection', (e) => {
    console.error('Promise Rejection:', e.reason);
  });

  await openDB();
  initRouterShell();

  registerMenuAndStatsScreens();
  registerGrimScreen();
  registerBagScreens();
  registerNightScreen();
  registerDayAndVoteScreens();

  navigate('menu');
}

bootstrap();