import { provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, withHashLocation } from '@angular/router';
import { App } from './app/app';
import { routes } from './app/app.routes';
import { applyStoredTheme } from './core/theme';

applyStoredTheme();
bootstrapApplication(App, {
  providers: [
    provideZonelessChangeDetection(),
    document.documentElement.hasAttribute('data-midaan-demo')
      ? provideRouter(routes, withHashLocation())
      : provideRouter(routes),
  ],
}).catch((e) => console.error(e));
