import { FastifyInstance } from 'fastify';
import { CatalogQueries } from '../../../../domain/ports/in/CatalogQueries';
import { SiteSettingsAdmin } from '../../../../domain/ports/in/SiteSettingsAdmin';
import { AppConfig } from '../../../../infrastructure/config';
import { Locale, LOCALES } from '../../../../domain/model/Locale';
import { ProductCategory } from '../../../../domain/model/ProductCategory';
import { categorySegment, localizeHref, localePrefix, productPath } from '../../../../i18n/urls';
import { baseViewModel, homeViewData, productViewData, PageKey } from '../viewModel';

interface PageRouteDeps {
  config: AppConfig;
  catalog: CatalogQueries;
  siteSettings: Pick<SiteSettingsAdmin, 'current'>;
}

/**
 * Driving (inbound) adapter: the five portfolio pages, registered once per
 * language. Turkish is served at the root; English and German under /en and /de
 * (see {@link localePrefix}). Handlers are thin — they call the inbound
 * {@link CatalogQueries} port with the request's locale and hand the localized
 * result to a template.
 */
function registerLocalizedPages(
  app: FastifyInstance,
  { config, catalog, siteSettings, locale }: PageRouteDeps & { locale: Locale },
): void {
  const base = (page: PageKey) =>
    baseViewModel(config, page, new Date().getFullYear(), locale, siteSettings.current());

  app.get('/', async (_req, reply) => {
    const [featured, dolls, bags] = await Promise.all([
      catalog.listFeatured(locale),
      catalog.listByCategory('doll', locale),
      catalog.listByCategory('bag', locale),
    ]);
    return reply.view('pages/home.ejs', { ...base('home'), ...homeViewData(featured, dolls, bags, locale) });
  });

  app.get('/story', async (_req, reply) => {
    return reply.view('pages/story.ejs', { ...base('story') });
  });

  app.get('/dolls', async (_req, reply) => {
    const dolls = await catalog.listByCategory('doll', locale);
    return reply.view('pages/dolls.ejs', { ...base('dolls'), products: dolls });
  });

  app.get('/bags', async (_req, reply) => {
    const bags = await catalog.listByCategory('bag', locale);
    return reply.view('pages/bags.ejs', { ...base('bags'), products: bags });
  });

  app.get('/contact', async (_req, reply) => {
    return reply.view('pages/contact.ejs', { ...base('contact') });
  });

  // Single-product pages hang off their category: /dolls/:slug and /bags/:slug.
  // Each piece has one canonical URL. An old URL — a slug from before a rename,
  // or the other category's segment after a category change — gets a permanent
  // redirect to it, so links already shared (e.g. on Instagram) keep working.
  const renderProduct =
    (expected: ProductCategory) =>
    async (req: { params: unknown; url: string }, reply: import('fastify').FastifyReply) => {
      const { slug } = req.params as { slug: string };
      const product = await catalog.getBySlug(slug, locale);
      if (!product || product.category !== expected) {
        const moved = product ?? (await catalog.getByPreviousSlug(slug, locale));
        if (moved) {
          return reply.redirect(localizeHref(locale, productPath(moved.category, moved.slug)), 301);
        }
        reply.code(404);
        return reply.view('pages/not-found.ejs', { ...base('home'), requestedPath: req.url });
      }
      const view = base(categorySegment(product.category));
      return reply.view('pages/product.ejs', {
        ...view,
        ...productViewData(product, config, view),
      });
    };

  app.get('/dolls/:slug', renderProduct('doll'));
  app.get('/bags/:slug', renderProduct('bag'));
}

export async function registerPageRoutes(
  app: FastifyInstance,
  { config, catalog, siteSettings }: PageRouteDeps,
): Promise<void> {
  for (const locale of LOCALES) {
    const prefix = localePrefix(locale);
    await app.register(
      async (scope) => {
        registerLocalizedPages(scope, { config, catalog, siteSettings, locale });
      },
      prefix ? { prefix } : {},
    );
  }

  // Lightweight health check for load balancers / Ansible smoke tests (locale-free).
  app.get('/healthz', async () => ({ status: 'ok' }));
}
