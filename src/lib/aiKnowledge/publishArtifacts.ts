import {
  renderAiPortalHtml,
  renderKnowledgeMarkdownFiles,
  renderLlmsFullTxt,
  renderLlmsTxt,
  renderManifest,
  renderOpenApiSpec,
  renderProgramShards,
  renderSitemaps,
} from './renderers.ts';
import {
  assertOutputPayloadClean,
  containsForbiddenKeyRecursive,
} from './sanitize.ts';
import type { PublicKnowledgeSnapshot } from './types.ts';

export interface RenderedArtifactFile {
  relativePath: string; // relative to public/ root, e.g. 'llms.txt' or 'ai/manifest.json'
  content: string;
  contentType: string;
}

export function buildAllStaticKnowledgeArtifacts(
  snapshot: PublicKnowledgeSnapshot,
  options?: { extraForbiddenStrings?: string[] }
): {
  files: RenderedArtifactFile[];
  totalBytes: number;
} {
  const manifest = renderManifest(snapshot);
  const llmsTxt = renderLlmsTxt(snapshot);
  const llmsFullTxt = renderLlmsFullTxt(snapshot);
  const markdownMap = renderKnowledgeMarkdownFiles(snapshot);
  const openApi = renderOpenApiSpec(snapshot);
  const shards = renderProgramShards(snapshot);
  const aiPortalHtml = renderAiPortalHtml(snapshot);
  const { mainSitemapXml, aiSitemapXml } = renderSitemaps(snapshot);

  const programmesPayload = {
    version: snapshot.version,
    generatedAt: snapshot.generatedAt,
    canonicalDomain: snapshot.canonicalDomain,
    reconciliation: snapshot.reconciliation,
    programmes: snapshot.programmes,
  };

  const faqPayload = {
    version: snapshot.version,
    generatedAt: snapshot.generatedAt,
    canonicalDomain: snapshot.canonicalDomain,
    totalCount: snapshot.faqs.length,
    faqs: snapshot.faqs,
  };

  const searchIndexPayload = {
    version: snapshot.version,
    generatedAt: snapshot.generatedAt,
    canonicalDomain: snapshot.canonicalDomain,
    totalCount: snapshot.searchIndex.length,
    documents: snapshot.searchIndex,
  };

  // Recursive key-level privacy defense check on all structured payloads
  const structuredPayloads: Array<[string, unknown]> = [
    ['manifest', manifest],
    ['programmes', programmesPayload],
    ['programmesIndex', shards.indexJson],
    ['faq', faqPayload],
    ['searchIndex', searchIndexPayload],
    ['openapi', openApi],
  ];

  for (const [label, obj] of structuredPayloads) {
    const forbiddenKeyHit = containsForbiddenKeyRecursive(obj, label);
    if (forbiddenKeyHit) {
      throw new Error(`Privacy guard rejected forbidden key path: ${forbiddenKeyHit}`);
    }
  }

  const files: RenderedArtifactFile[] = [
    {
      relativePath: 'llms.txt',
      content: llmsTxt,
      contentType: 'text/plain; charset=utf-8',
    },
    {
      relativePath: 'llms-full.txt',
      content: llmsFullTxt,
      contentType: 'text/plain; charset=utf-8',
    },
    {
      relativePath: 'openapi.json',
      content: `${JSON.stringify(openApi, null, 2)}\n`,
      contentType: 'application/json; charset=utf-8',
    },
    {
      relativePath: 'sitemap.xml',
      content: mainSitemapXml,
      contentType: 'application/xml; charset=utf-8',
    },
    {
      relativePath: 'ai/index.html',
      content: aiPortalHtml,
      contentType: 'text/html; charset=utf-8',
    },
    {
      relativePath: 'ai/manifest.json',
      content: `${JSON.stringify(manifest, null, 2)}\n`,
      contentType: 'application/json; charset=utf-8',
    },
    {
      relativePath: 'ai/programmes.json',
      content: `${JSON.stringify(programmesPayload, null, 2)}\n`,
      contentType: 'application/json; charset=utf-8',
    },
    {
      relativePath: 'ai/programmes/index.json',
      content: `${JSON.stringify(shards.indexJson, null, 2)}\n`,
      contentType: 'application/json; charset=utf-8',
    },
    {
      relativePath: 'ai/faq.json',
      content: `${JSON.stringify(faqPayload, null, 2)}\n`,
      contentType: 'application/json; charset=utf-8',
    },
    {
      relativePath: 'ai/search-index.json',
      content: `${JSON.stringify(searchIndexPayload, null, 2)}\n`,
      contentType: 'application/json; charset=utf-8',
    },
    {
      relativePath: 'ai/openapi.json',
      content: `${JSON.stringify(openApi, null, 2)}\n`,
      contentType: 'application/json; charset=utf-8',
    },
    {
      relativePath: 'ai/sitemap.xml',
      content: aiSitemapXml,
      contentType: 'application/xml; charset=utf-8',
    },
  ];

  for (const [fileName, mdContent] of Object.entries(markdownMap)) {
    files.push({
      relativePath: `ai/knowledge/${fileName}`,
      content: mdContent,
      contentType: 'text/markdown; charset=utf-8',
    });
  }

  for (const [catFile, payload] of Object.entries(shards.byCategory)) {
    files.push({
      relativePath: `ai/programmes/${catFile}`,
      content: `${JSON.stringify(payload, null, 2)}\n`,
      contentType: 'application/json; charset=utf-8',
    });
  }

  for (const [slugFile, progPayload] of Object.entries(shards.bySlug)) {
    const keyHit = containsForbiddenKeyRecursive(progPayload, `shard:${slugFile}`);
    if (keyHit) {
      throw new Error(`Privacy guard rejected shard key path: ${keyHit}`);
    }
    files.push({
      relativePath: `ai/programmes/${slugFile}`,
      content: `${JSON.stringify(progPayload, null, 2)}\n`,
      contentType: 'application/json; charset=utf-8',
    });
  }

  // Validate every artifact before caller writes/exports anything
  let totalBytes = 0;
  const extraForbidden = (options?.extraForbiddenStrings || []).filter(Boolean);

  for (const file of files) {
    if (!file.content || file.content.trim().length < 10) {
      throw new Error(`Validation failed: artifact ${file.relativePath} is unexpectedly empty`);
    }
    assertOutputPayloadClean(file.content, file.relativePath);
    for (const secretStr of extraForbidden) {
      if (file.content.includes(secretStr)) {
        throw new Error(
          `Security canary violation: forbidden token appeared inside ${file.relativePath}`
        );
      }
    }
    if (file.relativePath.endsWith('.json')) {
      JSON.parse(file.content);
    } else if (file.relativePath.endsWith('.xml')) {
      const openUrls = (file.content.match(/<url>/g) || []).length;
      const closeUrls = (file.content.match(/<\/url>/g) || []).length;
      if (
        !file.content.includes('<?xml version="1.0"') ||
        !file.content.includes('</urlset>') ||
        openUrls === 0 ||
        openUrls !== closeUrls
      ) {
        throw new Error(`XML validation failed for ${file.relativePath}`);
      }
      if (
        file.content.includes('jaystarblissstudios.com/admin') ||
        file.content.includes('jaystarblissstudios.com/portal') ||
        file.content.includes('jaystarblissstudios.com/register')
      ) {
        throw new Error(`Private route accidentally included in sitemap ${file.relativePath}`);
      }
    }
    totalBytes += new TextEncoder().encode(file.content).length;
  }

  return { files, totalBytes };
}
