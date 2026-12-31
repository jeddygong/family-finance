import {
  createRouter,
  createWebHashHistory,
  createWebHistory,
  type RouteRecordRaw,
  type Router,
  type RouterHistory,
} from 'vue-router';
import { isDemo } from '../demo-mode';
import { useAuthStore } from '../stores/auth';

export const routes: RouteRecordRaw[] = [
  {
    path: '/setup',
    name: 'setup',
    component: () => import('../views/auth/SetupView.vue'),
    meta: { layout: 'auth', publicOnlyWhenUninitialized: true },
  },
  {
    path: '/login',
    name: 'login',
    component: () => import('../views/auth/LoginView.vue'),
    meta: { layout: 'auth', guestOnly: true },
  },
  {
    path: '/invite/:token',
    name: 'invite-accept',
    component: () => import('../views/auth/InviteAcceptView.vue'),
    meta: { layout: 'auth', publicTokenPage: true },
  },
  {
    path: '/reset-password/:token',
    name: 'reset-password',
    component: () => import('../views/auth/ResetPasswordView.vue'),
    meta: { layout: 'auth', publicTokenPage: true },
  },
  {
    path: '/',
    name: 'overview',
    component: () => import('../views/ledger/OverviewView.vue'),
    meta: { requiresAuth: true, navKey: 'overview' },
  },
  {
    path: '/accounts',
    name: 'accounts',
    component: () => import('../views/ledger/AccountsView.vue'),
    meta: { requiresAuth: true, navKey: 'accounts' },
  },
  {
    path: '/ledger',
    name: 'ledger',
    component: () => import('../views/ledger/TodayView.vue'),
    meta: { requiresAuth: true, navKey: 'ledger' },
  },
  {
    path: '/transactions/new',
    name: 'transaction-new',
    component: () => import('../views/ledger/TransactionFormView.vue'),
    meta: { requiresAuth: true, navKey: 'ledger' },
  },
  {
    path: '/transactions/:id/edit',
    name: 'transaction-edit',
    component: () => import('../views/ledger/TransactionFormView.vue'),
    meta: { requiresAuth: true, navKey: 'ledger' },
  },
  {
    path: '/month',
    name: 'month',
    component: () => import('../views/ledger/MonthView.vue'),
    meta: { requiresAuth: true, navKey: 'month' },
  },
  {
    path: '/holdings',
    name: 'holdings',
    component: () => import('../views/holdings/HoldingsListView.vue'),
    meta: { requiresAuth: true, navKey: 'holdings' },
  },
  {
    path: '/holdings/new',
    name: 'holding-new',
    component: () => import('../views/holdings/HoldingCreateView.vue'),
    meta: { requiresAuth: true, navKey: 'holdings' },
  },
  {
    path: '/holdings/list',
    name: 'holdings-list',
    component: () => import('../views/holdings/HoldingsTableView.vue'),
    meta: { requiresAuth: true, navKey: 'holdings' },
  },
  {
    path: '/holdings/bank-mappings',
    name: 'bank-mappings',
    component: () => import('../views/settings/BankMappingsView.vue'),
    meta: { requiresAuth: true, requiresAdmin: true, navKey: 'settings' },
  },
  {
    path: '/holdings/:id',
    name: 'holding-detail',
    component: () => import('../views/holdings/HoldingDetailView.vue'),
    meta: { requiresAuth: true, navKey: 'holdings' },
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('../views/settings/SettingsView.vue'),
    meta: { requiresAuth: true, navKey: 'settings' },
  },
  {
    path: '/settings/members',
    name: 'settings-members',
    component: () => import('../views/settings/MembersManageView.vue'),
    meta: { requiresAuth: true, requiresAdmin: true, navKey: 'settings' },
  },
  {
    path: '/settings/categories',
    name: 'settings-categories',
    component: () => import('../views/settings/CategoriesManageView.vue'),
    meta: { requiresAuth: true, requiresAdmin: true, navKey: 'settings' },
  },
  {
    path: '/settings/institutions',
    name: 'settings-institutions',
    component: () => import('../views/settings/InstitutionsManageView.vue'),
    meta: { requiresAuth: true, requiresAdmin: true, navKey: 'settings' },
  },
  {
    path: '/settings/csv-import',
    name: 'settings-csv-import',
    component: () => import('../views/settings/CsvImportView.vue'),
    meta: { requiresAuth: true, requiresAdmin: true, navKey: 'settings' },
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/',
  },
];

export function createAppRouter(history?: RouterHistory): Router {
  const router = createRouter({
    history: history ?? (isDemo ? createWebHashHistory(import.meta.env.BASE_URL) : createWebHistory()),
    routes,
    scrollBehavior: (to, from) => {
      if (to.path === from.path && to.query.memberId !== from.query.memberId) return false;
      return { top: 0 };
    },
  });

  router.beforeEach(async (to) => {
    if (
      isDemo &&
      (to.meta.layout === 'auth' || to.meta.navKey === 'settings' || to.name === 'holding-new')
    ) {
      return { name: to.name === 'holding-new' ? 'holdings' : 'overview' };
    }

    const auth = useAuthStore();
    if (!auth.bootstrapped) {
      try {
        await auth.bootstrap();
      } catch {
        return to.path === '/login' ? true : { path: '/login' };
      }
    }

    if (!auth.initialized) {
      if (to.path === '/setup') return true;
      return { path: '/setup' };
    }

    if (to.meta.publicTokenPage) {
      return true;
    }

    if (!auth.isAuthenticated) {
      if (to.path === '/login') return true;
      return {
        path: '/login',
        query:
          to.fullPath && to.fullPath !== '/' && to.path !== '/setup'
            ? { redirect: to.fullPath }
            : undefined,
      };
    }

    if (to.path === '/login' || to.path === '/setup') {
      return { path: '/' };
    }

    if (to.meta.requiresAdmin && !auth.isAdmin) {
      return { path: '/settings' };
    }

    return true;
  });

  return router;
}
