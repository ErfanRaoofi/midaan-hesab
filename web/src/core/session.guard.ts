import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { pages } from '../catalog/config';
import { canViewPage } from '../catalog/navigation';
import { WorkspaceStore } from './workspace.store';

function session() {
  return { router: inject(Router), store: inject(WorkspaceStore) };
}

export const homeGuard: CanActivateFn = async () => {
  const { router, store } = session();
  await store.whenReady();
  return router.parseUrl(store.sessionPath());
};

export const loginGuard: CanActivateFn = async () => {
  const { router, store } = session();
  await store.whenReady();
  if (store.identity) return router.parseUrl(store.sessionPath());
  return true;
};

export const organizationGuard: CanActivateFn = async () => {
  const { router, store } = session();
  await store.whenReady();
  if (!store.identity) return router.parseUrl('/login');
  if (store.identity.organization) return router.parseUrl(store.sessionPath());
  return true;
};

export const yearGuard: CanActivateFn = async () => {
  const { router, store } = session();
  await store.whenReady();
  if (!store.identity) return router.parseUrl('/login');
  if (!store.identity.organization) return router.parseUrl('/organizations');
  if (store.identity.period) return router.parseUrl(store.sessionPath());
  return true;
};

export const ownerGuard: CanActivateFn = async () => {
  const { router, store } = session();
  await store.whenReady();
  if (!store.identity?.platformAdmin) return router.parseUrl(store.sessionPath());
  if (!store.ownerPanel) await store.openOwner();
  return !!store.ownerPanel;
};

export const archiveGuard: CanActivateFn = async () => {
  const { router, store } = session();
  await store.whenReady();
  if (!store.archiveMode) return router.parseUrl(store.sessionPath());
  return true;
};

export const workspaceGuard: CanActivateFn = async () => {
  const { router, store } = session();
  await store.whenReady();
  if (!store.me || store.archiveMode || store.ownerPanel)
    return router.parseUrl(store.sessionPath());
  return true;
};

export const pageGuard: CanActivateFn = async (route) => {
  const { router, store } = session();
  await store.whenReady();
  if (!store.me) return router.parseUrl(store.sessionPath());
  const id = String(
    route.routeConfig?.path === ':pageId' ? route.paramMap.get('pageId') : route.routeConfig?.path,
  );
  const page = pages.find((item) => item.id === id);
  if (!page || !canViewPage(page, store.role) || !store.visible.some((item) => item.id === id))
    return router.parseUrl('/' + (store.firstPage()?.id ?? 'dashboard'));
  const ok = await store.activatePage(id);
  return ok ? true : router.parseUrl('/' + store.page.id);
};
