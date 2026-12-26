import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import 'element-plus/dist/index.css';
import './styles/fonts';
import './styles/tokens.css';
import './styles/element-theme.css';
import './styles/base.css';
import App from './App.vue';
import { setUnauthorizedHandler } from './api/client';
import { createAppRouter } from './router';
import { useAuthStore } from './stores/auth';
import { useDictionaryStore } from './stores/dictionary';

const app = createApp(App);
const pinia = createPinia();
const router = createAppRouter();

app.use(pinia);
app.use(router);
app.use(ElementPlus, { locale: zhCn });

setUnauthorizedHandler(() => {
  const auth = useAuthStore(pinia);
  const dict = useDictionaryStore(pinia);
  auth.clearSession();
  dict.reset();
  const current = router.currentRoute.value;
  if (!current.meta.publicTokenPage && current.path !== '/login' && current.path !== '/setup') {
    void router.replace({
      path: '/login',
      query:
        current.fullPath && current.fullPath !== '/' ? { redirect: current.fullPath } : undefined,
    });
  }
});

async function bootstrapApp() {
  await router.isReady();
  app.mount('#app');
}

void bootstrapApp();
