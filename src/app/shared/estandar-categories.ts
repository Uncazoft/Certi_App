import { Estandar } from '../core/services/estandares.service';

/**
 * Metadatos visuales de las categorías de estándares — compartidos entre el
 * catálogo del candidato (mis-fichas), el catálogo público (/certificaciones),
 * la página principal (home) y las vistas administrativas.
 */
export interface CategoryMeta {
  icon: 'book' | 'heart' | 'sparkles' | 'layers' | 'cpu' | 'star';
  colorClass: string;
  /** Color de acento (hex) — usado en las tarjetas y píldoras de categoría. */
  color: string;
  emoji: string;
  description: string;
}

export interface CategoryGroup {
  name: string;
  meta: CategoryMeta;
  count: number;
  estandares: Estandar[];
}

export const DEFAULT_CATEGORY = 'Otros servicios';

const CATEGORY_META_MAP: Record<string, CategoryMeta> = {
  'Educación': {
    icon: 'book',
    colorClass: 'cat-theme-indigo',
    color: '#4f46e5',
    emoji: '📚',
    description: 'Estándares de formación del capital humano, docencia, tutoría y diseño de cursos presenciales y en línea.',
  },
  'Derechos humanos y salud': {
    icon: 'heart',
    colorClass: 'cat-theme-rose',
    color: '#e11d48',
    emoji: '🩺',
    description: 'Servicios de atención médica, primeros auxilios, asistencia social, igualdad y protección integral de derechos.',
  },
  'Belleza': {
    icon: 'sparkles',
    colorClass: 'cat-theme-pink',
    color: '#db2777',
    emoji: '✨',
    description: 'Servicios cosmetológicos faciales, cuidado y coloración capilar, aplicación de uñas y estética profesional.',
  },
  'Otros servicios': {
    icon: 'layers',
    colorClass: 'cat-theme-amber',
    color: '#d97706',
    emoji: '⚙️',
    description: 'Competencias técnicas y operativas: atención al cliente, idiomas, instalaciones especializadas y evaluación.',
  },
  'Tecnología': {
    icon: 'cpu',
    colorClass: 'cat-theme-teal',
    color: '#0d9488',
    emoji: '💻',
    description: 'Tecnologías de la información, plataformas digitales y herramientas síncronas de aprendizaje.',
  },
  'Administración': {
    icon: 'star',
    colorClass: 'cat-theme-sky',
    color: '#0284c7',
    emoji: '📊',
    description: 'Gestión de proyectos, procesos administrativos, liderazgo de equipos y desarrollo organizacional.',
  },
  'Cine': {
    icon: 'star',
    colorClass: 'cat-theme-violet',
    color: '#7c3aed',
    emoji: '🎬',
    description: 'Competencias para la producción audiovisual y cinematográfica en sus distintas etapas.',
  },
  'Turismo': {
    icon: 'star',
    colorClass: 'cat-theme-emerald',
    color: '#059669',
    emoji: '🧭',
    description: 'Atención al visitante, guías de turistas y servicios de hospitalidad.',
  },
};

export function resolveCategoryMeta(catName: string): CategoryMeta {
  const clean = (catName || '').trim();
  const match = Object.keys(CATEGORY_META_MAP).find(
    k => k.toLowerCase() === clean.toLowerCase() || clean.toLowerCase().includes(k.toLowerCase())
  );
  if (match) return CATEGORY_META_MAP[match];

  return {
    icon: 'star',
    colorClass: 'cat-theme-slate',
    color: '#475569',
    emoji: '🏷️',
    description: 'Estándares de competencia laboral certificados ante el Sistema Nacional de Competencias (CONOCER).',
  };
}

export function categoryOf(e: Estandar): string {
  return e.categoria?.trim() || DEFAULT_CATEGORY;
}

/** Categorías presentes en la lista con sus conteos, de mayor a menor. */
export function buildCategories(estandares: Estandar[]): { name: string; count: number; meta: CategoryMeta }[] {
  const counts = new Map<string, number>();
  for (const e of estandares) {
    const cat = categoryOf(e);
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count, meta: resolveCategoryMeta(name) }))
    .sort((a, b) => b.count - a.count);
}

/** Filtra por texto (código, nombre o categoría) y agrupa por categoría. */
export function groupEstandares(estandares: Estandar[], query: string, categoryFilter: string): CategoryGroup[] {
  const q = query.trim().toLowerCase();
  const filtered = estandares.filter(e => {
    if (!q) return true;
    return (
      e.codigo.toLowerCase().includes(q) ||
      e.nombre.toLowerCase().includes(q) ||
      (e.categoria?.toLowerCase().includes(q) ?? false)
    );
  });

  const groupsMap = new Map<string, Estandar[]>();
  for (const e of filtered) {
    const cat = categoryOf(e);
    if (!groupsMap.has(cat)) groupsMap.set(cat, []);
    groupsMap.get(cat)!.push(e);
  }

  const groups: CategoryGroup[] = [];
  for (const [name, items] of groupsMap.entries()) {
    if (categoryFilter !== 'TODAS' && name !== categoryFilter) continue;
    groups.push({ name, meta: resolveCategoryMeta(name), count: items.length, estandares: items });
  }
  return groups.sort((a, b) => b.count - a.count);
}
