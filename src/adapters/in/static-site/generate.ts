import path from 'node:path';
import fs from 'node:fs/promises';
import ejs from 'ejs';
import { loadConfig, AppConfig } from '../../../infrastructure/config';
import { buildContainer } from '../../../infrastructure/container';
import { CatalogQueries } from '../../../domain/ports/in/CatalogQueries';
import { DEFAULT_LOCALE, Locale, LOCALES } from '../../../domain/model/Locale';
import { categorySegment, localePrefix } from '../../../i18n/urls';
import { baseViewModel, BaseViewModel, homeViewData, productViewData, PageKey } from '../web/viewModel';

/**
 * Driving (inbound) adapter: a static-site generator.
 *
 * It reuses the EXACT same domain + application core as the Fastify server —
 * only the delivery mechanism differs. Each page is rendered to a plain .html
 * file and the /public assets are copied alongside, producing a fully static
 * site that can be hosted for free on Netlify or GitHub Pages (no server, no
 * running Node process, no cost beyond a domain name).
 *
 *   npm run generate        → writes ./dist-site
 *
 * Extensionless links (/story, /dolls, …) are served as story.html / dolls.html
 * automatically by both Netlify and GitHub Pages, so the same nav works whether
 * the site is served by this static output or by the dynamic Fastify server.
 *
 * Every page is rendered once per language: Turkish at the site root and English
 * / German under en/ and de/ subfolders (matching the Fastify URL structure).
 */

interface PageSpec {
  out: string; // output filename, relative to the (per-locale) site root
  view: string; // EJS template, relative to viewsDir
  page: PageKey; // for nav highlighting
  data: (locale: Locale, view: BaseViewModel) => Promise<Record<string, unknown>>; // page-specific view data
}

async function pageSpecs(catalog: CatalogQueries, config: AppConfig): Promise<PageSpec[]> {
  const specs: PageSpec[] = [
    {
      out: 'index.html',
      view: 'pages/home.ejs',
      page: 'home',
      data: async (locale) => {
        const [featured, dolls, bags] = await Promise.all([
          catalog.listFeatured(locale),
          catalog.listByCategory('doll', locale),
          catalog.listByCategory('bag', locale),
        ]);
        return homeViewData(featured, dolls, bags, locale);
      },
    },
    { out: 'story.html', view: 'pages/story.ejs', page: 'story', data: async () => ({}) },
    {
      out: 'dolls.html',
      view: 'pages/dolls.ejs',
      page: 'dolls',
      data: async (locale) => ({ products: await catalog.listByCategory('doll', locale) }),
    },
    {
      out: 'bags.html',
      view: 'pages/bags.ejs',
      page: 'bags',
      data: async (locale) => ({ products: await catalog.listByCategory('bag', locale) }),
    },
    { out: 'contact.html', view: 'pages/contact.ejs', page: 'contact', data: async () => ({}) },
    {
      out: '404.html',
      view: 'pages/not-found.ejs',
      page: 'home',
      data: async () => ({ requestedPath: '' }),
    },
  ];

  // One detail page per piece: /dolls/<slug> and /bags/<slug>, each written to a
  // matching subfolder so the URL structure mirrors the Fastify server exactly.
  const [dolls, bags] = await Promise.all([
    catalog.listByCategory('doll', DEFAULT_LOCALE),
    catalog.listByCategory('bag', DEFAULT_LOCALE),
  ]);
  for (const product of [...dolls, ...bags]) {
    const segment = categorySegment(product.category);
    specs.push({
      out: `${segment}/${product.slug}.html`,
      view: 'pages/product.ejs',
      page: segment,
      data: async (locale, view) => {
        const localized = (await catalog.getBySlug(product.slug, locale)) ?? product;
        return productViewData(localized, config, view);
      },
    });
  }

  return specs;
}

async function copyDir(src: string, dest: string): Promise<void> {
  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyDir(from, to);
    } else if (entry.isFile()) {
      await fs.copyFile(from, to);
    }
  }
}

/**
 * Optionally prefix all root-absolute URLs so the site can live under a
 * sub-path (e.g. GitHub Pages project sites: username.github.io/<repo>/).
 * Set BASE_PATH="/orgulog" for that case. Default is "" (root hosting).
 */
function applyBasePath(html: string, basePath: string): string {
  if (!basePath) return html;
  const clean = basePath.replace(/\/$/, '');
  // Rewrite href="/..." and src="/..." but leave protocol-relative (//) alone.
  return html.replace(/(href|src)="\/(?!\/)/g, `$1="${clean}/`);
}

async function generate(config: AppConfig, outDir: string): Promise<void> {
  const basePath = process.env.BASE_PATH ?? '';
  const container = await buildContainer(config);
  try {
    const specs = await pageSpecs(container.catalog, config);
    const year = new Date().getFullYear();

    await fs.rm(outDir, { recursive: true, force: true });
    await fs.mkdir(outDir, { recursive: true });

    // 1. render every page, once per language (tr at root, en/ and de/ subfolders)
    for (const locale of LOCALES) {
      const prefix = localePrefix(locale); // '' | '/en' | '/de'
      const localeDir = prefix ? path.join(outDir, locale) : outDir;
      await fs.mkdir(localeDir, { recursive: true });
      for (const spec of specs) {
        const templatePath = path.join(config.viewsDir, spec.view);
        const view = baseViewModel(config, spec.page, year, locale, container.siteSettings.current());
        const data = { ...view, ...(await spec.data(locale, view)) };
        const html = applyBasePath(await ejs.renderFile(templatePath, data), basePath);
        const outPath = path.join(localeDir, spec.out);
        await fs.mkdir(path.dirname(outPath), { recursive: true }); // product pages live in dolls/ & bags/
        await fs.writeFile(outPath, html, 'utf8');
        console.log(`  ✓ ${prefix ? `${locale}/` : ''}${spec.out}`);
      }
    }

    // 2. copy static assets (css/js/images) to the site root
    await copyDir(config.publicDir, outDir);
    console.log('  ✓ public/ assets');

    // 3. GitHub Pages: skip Jekyll processing so files like _redirects survive
    await fs.writeFile(path.join(outDir, '.nojekyll'), '', 'utf8');

    // NOTE: with a database, product images are served at /media/<id> by the
    // running app — the static export cannot serve those. The static generator
    // is best used in no-DB (file-image) mode.
    console.log(`\nStatic site written to ${outDir}${basePath ? ` (base "${basePath}")` : ''}`);
  } finally {
    await container.close();
  }
}

async function main(): Promise<void> {
  const config = loadConfig();
  const outDir = path.resolve(process.cwd(), process.env.SITE_OUT ?? 'dist-site');
  console.log('Generating static site…');
  await generate(config, outDir);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
