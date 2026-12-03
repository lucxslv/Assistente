import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import { RichCodeBlock } from './RichCodeBlock';
import { MarkdownBlock } from '../protocol';

const richMarkdownSanitizeSchema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'details', 'summary'],
  attributes: {
    ...defaultSchema.attributes,
    details: ['open'],
  },
};

function isSafeUrl(url?: string): boolean {
  if (!url) return false;
  const clean = url.trim().toLowerCase();
  // Bloqueia esquemas perigosos como javascript:, data:, vbscript:
  return (
    clean.startsWith('http://') ||
    clean.startsWith('https://') ||
    clean.startsWith('mailto:') ||
    clean.startsWith('/') ||
    clean.startsWith('#')
  );
}

export const RichMarkdown: React.FC<MarkdownBlock> = ({ content }) => {
  return (
    <div className="rich-markdown max-w-none text-[14px] leading-relaxed break-words text-[#E5E7EB] select-text">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          rehypeRaw,
          [rehypeSanitize, richMarkdownSanitizeSchema],
          [rehypeKatex, { throwOnError: false, strict: 'ignore' }],
        ]}
        components={{
          pre({ children }) {
            return <>{children}</>;
          },
          code({ className, children, ...props }) {
            const match = /language-(\w+)/.exec(className || '');
            const rawCode = String(children).replace(/\n$/, '');
            const isMultiline = rawCode.includes('\n');

            if (match || isMultiline) {
              return (
                <RichCodeBlock
                  type="code"
                  language={match ? match[1] : 'text'}
                  code={rawCode}
                />
              );
            }

            // Extract safe props, avoiding ref conflicts
            const { ref, ...safeProps } = props;
            return (
              <code
                className="px-1.5 py-0.5 rounded bg-white/[0.08] text-primary font-mono text-[12px] font-normal border border-white/[0.04]"
                {...safeProps}
              >
                {children}
              </code>
            );
          },
          table({ children, ...props }) {
            const { ref, ...safeProps } = props;
            return (
              <div className="my-3 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0E0F12]">
                <table {...safeProps} className="min-w-full divide-y divide-white/[0.08] text-left text-xs font-sans">
                  {children}
                </table>
              </div>
            );
          },
          thead({ children }) {
            return <thead className="bg-[#14161C] font-semibold text-[#F3F4F6]">{children}</thead>;
          },
          th({ children }) {
            return <th className="px-3.5 py-2.5 border-b border-white/[0.08]">{children}</th>;
          },
          td({ children }) {
            return <td className="px-3.5 py-2.5 border-b border-white/[0.04] text-[#D1D5DB]">{children}</td>;
          },
          a({ href, children }) {
            const safe = isSafeUrl(href);
            if (!safe) {
              return <span className="underline text-[#9CA3AF]">{children}</span>;
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:text-primary-hover underline underline-offset-2 transition-colors inline-flex items-center gap-0.5"
              >
                {children}
              </a>
            );
          },
          details({ children, ...props }) {
            const { ref, ...safeProps } = props;
            return (
              <details
                {...safeProps}
                className="my-3 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5"
              >
                {children}
              </details>
            );
          },
          summary({ children }) {
            return (
              <summary className="cursor-pointer select-none font-medium text-[#E5E7EB] marker:text-primary">
                {children}
              </summary>
            );
          },
          blockquote({ children }) {
            return (
              <blockquote className="border-l-2 border-primary/70 pl-3.5 my-3 text-[#9CA3AF] italic bg-white/[0.02] py-1.5 rounded-r">
                {children}
              </blockquote>
            );
          },
          ul({ children }) {
            return <ul className="list-disc pl-5 my-2.5 space-y-1 text-[#E5E7EB]">{children}</ul>;
          },
          ol({ children }) {
            return <ol className="list-decimal pl-5 my-2.5 space-y-1 text-[#E5E7EB]">{children}</ol>;
          },
          li({ children }) {
            return <li className="leading-relaxed pl-0.5">{children}</li>;
          },
          p({ children }) {
            return <p className="mb-3 last:mb-0 text-[#E5E7EB] leading-relaxed">{children}</p>;
          },
          h1({ children }) {
            return <h1 className="text-xl font-bold text-[#F3F4F6] mt-4 mb-2 pb-1 border-b border-white/[0.06]">{children}</h1>;
          },
          h2({ children }) {
            return <h2 className="text-lg font-semibold text-[#F3F4F6] mt-3.5 mb-2">{children}</h2>;
          },
          h3({ children }) {
            return <h3 className="text-base font-semibold text-[#F3F4F6] mt-3 mb-1.5 text-primary">{children}</h3>;
          },
          h4({ children }) {
            return <h4 className="text-sm font-semibold text-[#F3F4F6] mt-2 mb-1">{children}</h4>;
          },
          hr() {
            return <hr className="my-4 border-white/[0.08]" />;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};
