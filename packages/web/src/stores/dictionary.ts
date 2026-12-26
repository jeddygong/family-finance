import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { fetchCategories, type CategoryItem } from '../api/categories';
import { fetchFamilyOverview, type FamilyMember } from '../api/family';
import { fetchInstitutions, type InstitutionItem } from '../api/holdings';
import { useAuthStore } from './auth';

export const useDictionaryStore = defineStore('dictionary', () => {
  const members = ref<FamilyMember[]>([]);
  const categories = ref<CategoryItem[]>([]);
  const institutions = ref<InstitutionItem[]>([]);

  const membersLoaded = ref(false);
  const categoriesLoaded = ref(false);
  const institutionsLoaded = ref(false);

  const activeMembers = computed(() =>
    members.value.filter((member) => member.status === 'active'),
  );

  async function loadMembers(force = false): Promise<FamilyMember[]> {
    if (membersLoaded.value && !force) return members.value;
    const overview = await fetchFamilyOverview();
    members.value = overview.members;
    membersLoaded.value = true;
    const auth = useAuthStore();
    auth.setFamily(overview.family);
    auth.setPreferences(overview.preferences);
    return members.value;
  }

  async function loadCategories(force = false): Promise<CategoryItem[]> {
    if (categoriesLoaded.value && !force) return categories.value;
    const res = await fetchCategories();
    categories.value = res.items;
    categoriesLoaded.value = true;
    return categories.value;
  }

  async function loadInstitutions(force = false): Promise<InstitutionItem[]> {
    if (institutionsLoaded.value && !force) return institutions.value;
    const res = await fetchInstitutions();
    institutions.value = res.items;
    institutionsLoaded.value = true;
    return institutions.value;
  }

  function reset(): void {
    members.value = [];
    categories.value = [];
    institutions.value = [];
    membersLoaded.value = false;
    categoriesLoaded.value = false;
    institutionsLoaded.value = false;
  }

  return {
    members,
    activeMembers,
    categories,
    institutions,
    membersLoaded,
    categoriesLoaded,
    institutionsLoaded,
    loadMembers,
    loadCategories,
    loadInstitutions,
    reset,
  };
});
