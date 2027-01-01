import { defineComponent } from 'vue';
import { type RouteRecordRaw, createRouter, createWebHistory } from 'vue-router';

const RouteOutletStub = defineComponent({
  name: 'RouteOutletStub',
  render: () => null,
});

declare module 'vue-router' {
  interface RouteMeta {
    layout?: 'desktop' | 'mobile';
    section?:
      | 'dashboard'
      | 'inbox'
      | 'runs'
      | 'add-repo'
      | 'pipelines'
      | 'bank-presets'
      | 'costs'
      | 'runtimes'
      | 'slayer'
      | 'clue-trails'
      | 'plugins'
      | 'themes'
      | 'skill-card';
  }
}

export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'dashboard',
    component: RouteOutletStub,
    meta: { layout: 'desktop', section: 'dashboard' },
  },
  {
    path: '/inbox',
    name: 'inbox',
    component: RouteOutletStub,
    meta: { layout: 'desktop', section: 'inbox' },
  },
  {
    path: '/runs/:id',
    name: 'run-detail',
    component: RouteOutletStub,
    meta: { layout: 'desktop', section: 'runs' },
  },
  {
    path: '/add-repo',
    name: 'add-repo',
    component: RouteOutletStub,
    meta: { layout: 'desktop', section: 'add-repo' },
  },
  {
    path: '/pipelines',
    name: 'pipelines',
    component: RouteOutletStub,
    meta: { layout: 'desktop', section: 'pipelines' },
  },
  {
    path: '/bank-presets',
    name: 'bank-presets',
    component: RouteOutletStub,
    meta: { layout: 'desktop', section: 'bank-presets' },
  },
  {
    path: '/costs',
    name: 'costs',
    component: RouteOutletStub,
    meta: { layout: 'desktop', section: 'costs' },
  },
  {
    path: '/runtimes',
    name: 'runtimes',
    component: RouteOutletStub,
    meta: { layout: 'desktop', section: 'runtimes' },
  },
  {
    path: '/slayer',
    name: 'slayer',
    component: RouteOutletStub,
    meta: { layout: 'desktop', section: 'slayer' },
  },
  {
    path: '/clue-trails',
    name: 'clue-trails',
    component: RouteOutletStub,
    meta: { layout: 'desktop', section: 'clue-trails' },
  },
  {
    path: '/plugins',
    name: 'plugins',
    component: RouteOutletStub,
    meta: { layout: 'desktop', section: 'plugins' },
  },
  {
    path: '/themes',
    name: 'themes',
    component: RouteOutletStub,
    meta: { layout: 'desktop', section: 'themes' },
  },
  {
    path: '/skill-card',
    name: 'skill-card',
    component: RouteOutletStub,
    meta: { layout: 'desktop', section: 'skill-card' },
  },
  {
    path: '/m',
    name: 'mobile-root',
    component: RouteOutletStub,
    meta: { layout: 'mobile' },
  },
  {
    path: '/m/',
    name: 'mobile',
    component: RouteOutletStub,
    meta: { layout: 'mobile' },
  },
  {
    path: '/m/pair',
    name: 'mobile-pair',
    component: RouteOutletStub,
    meta: { layout: 'mobile' },
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/',
  },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});
