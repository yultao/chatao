import { useEffect, useState } from 'react';
import { useColorScheme } from '@mui/material/styles';

let nextId = 0;

/**
 * Mermaid's own render queue is global. Configure once, and never let a
 * diagram directive loosen `securityLevel` (it is in Mermaid's secure list).
 */
async function loadMermaid(colorScheme: 'light' | 'dark') {
  const mermaid = (await import('mermaid')).default;
  mermaid.startOnLoad = false;
  // Re-initialize per render so diagrams follow light/dark.
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: colorScheme === 'dark' ? 'dark' : 'neutral',
    look: 'classic',
    layout: 'dagre',
    fontFamily: 'Figtree, system-ui, sans-serif',
    logLevel: 'fatal',
  });
  return mermaid;
}

function isErrorOrUnsafeSvg(svg: string): boolean {
  if (!svg.includes('<svg')) return true;
  // Theme CSS always defines `.error-icon`. Only the error diagram's text means failure.
  if (svg.includes('Syntax error in text')) return true;
  return /<script[\s>]|javascript:/i.test(svg);
}

function CodeFallback({ source }: { source: string }) {
  return (
    <pre>
      <code className="language-mermaid">{source}</code>
    </pre>
  );
}

/**
 * Render one mermaid fence. Any failure — bad syntax, layout error, or a
 * rejected SVG — shows the original source as a code block.
 */
export function MermaidBlock({ source }: { source: string }) {
  const { colorScheme } = useColorScheme();
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const id = `chatao-mermaid-${++nextId}`;
    setSvg(null);
    setFailed(false);

    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:absolute;left:-10000px;top:0;pointer-events:none;';
    document.body.appendChild(host);

    void (async () => {
      try {
        const mermaid = await loadMermaid(colorScheme === 'dark' ? 'dark' : 'light');
        const parsed = await mermaid.parse(source, { suppressErrors: true });
        if (cancelled) return;
        if (parsed === false) {
          setFailed(true);
          return;
        }
        const { svg: rendered } = await mermaid.render(id, source, host);
        if (cancelled) return;
        if (isErrorOrUnsafeSvg(rendered)) {
          setFailed(true);
          return;
        }
        setSvg(rendered);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        host.remove();
        document.getElementById(id)?.remove();
        document.getElementById(`d${id}`)?.remove();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [source, colorScheme]);

  if (failed || svg == null) {
    return <CodeFallback source={source} />;
  }

  return (
    <div
      className="chatao-mermaid"
      role="img"
      aria-label="Diagram"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
