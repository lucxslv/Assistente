import React, { useState, useCallback } from 'react';
import { Copy, Check, Terminal } from 'lucide-react';
import { Highlight, Prism, themes } from 'prism-react-renderer';
import { CodeBlockData } from '../protocol';

const LANGUAGE_ALIASES: Record<string, string> = {
  bash: 'bash',
  csharp: 'csharp',
  cs: 'csharp',
  html: 'markup',
  js: 'javascript',
  jsonc: 'json',
  md: 'markdown',
  py: 'python',
  sh: 'bash',
  ts: 'typescript',
  tsx: 'tsx',
  txt: 'text',
  yml: 'yaml',
};

function resolveLanguage(language: string): string {
  const normalized = language.trim().toLowerCase();
  const resolved = LANGUAGE_ALIASES[normalized] ?? normalized;
  return Prism.languages[resolved] ? resolved : 'text';
}

export const RichCodeBlock: React.FC<CodeBlockData> = ({
  code = '',
  language = 'text',
  title,
  showLineNumbers = true,
}) => {
  const [copied, setCopied] = useState(false);
  const resolvedLanguage = resolveLanguage(language);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = code;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }, [code]);

  return (
    <div className="relative my-3.5 max-w-full min-w-0 overflow-hidden rounded-xl border border-white/[0.08] bg-[#12141A] text-left shadow-sm">
      <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#171922] px-3.5 py-1.5 font-mono text-[11px] select-none">
        <div className="flex min-w-0 items-center gap-2 pr-2">
          <Terminal className="h-3.5 w-3.5 shrink-0 text-primary" />
          <span className="shrink-0 text-[10.5px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
            {language || 'code'}
          </span>
          {title && (
            <span className="truncate border-l border-white/[0.08] pl-2 font-sans text-[11px] text-[#6B7280]">
              {title}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="tap flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] text-[#9CA3AF] transition-all hover:text-white active:scale-95 active:bg-white/[0.1]"
          title="Copiar código"
          aria-label="Copiar código para a área de transferência"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              <span className="font-medium text-emerald-400">Copiado</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copiar</span>
            </>
          )}
        </button>
      </div>

      <div className="overflow-x-auto overscroll-x-contain p-3.5 text-xs leading-relaxed sm:p-4 sm:text-[13px]">
        <Highlight theme={themes.vsDark} code={code} language={resolvedLanguage}>
          {({ className, style, tokens, getLineProps, getTokenProps }) => (
            <pre
              className={`${className} !m-0 !bg-transparent !p-0 font-mono`}
              style={{ ...style, background: 'transparent' }}
            >
              <code>
                {tokens.map((line, lineIndex) => (
                  <div
                    key={lineIndex}
                    {...getLineProps({ line })}
                    className="table-row"
                  >
                    {showLineNumbers && tokens.length > 1 && (
                      <span className="table-cell select-none pr-3 text-right text-[10.5px] text-[#4B5563]">
                        {lineIndex + 1}
                      </span>
                    )}
                    <span className="table-cell whitespace-pre">
                      {line.map((token, tokenIndex) => (
                        <span key={tokenIndex} {...getTokenProps({ token })} />
                      ))}
                    </span>
                  </div>
                ))}
              </code>
            </pre>
          )}
        </Highlight>
      </div>
    </div>
  );
};
