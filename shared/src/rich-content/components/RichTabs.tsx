import React, { useId, useState } from 'react';
import { TabsBlockData } from '../protocol';
import { RichMarkdown } from './RichMarkdown';

export const RichTabs: React.FC<TabsBlockData> = ({ tabs, defaultTab = 0 }) => {
  const tabId = useId();
  const [activeTab, setActiveTab] = useState(defaultTab);
  const selectedTab = Math.min(activeTab, tabs.length - 1);
  const activeContent = tabs[selectedTab];

  if (!activeContent) {
    return null;
  }

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const currentTab = Number((event.target as HTMLButtonElement).dataset.index);
    if (!Number.isInteger(currentTab)) {
      return;
    }

    let nextTab: number | undefined;

    if (event.key === 'ArrowRight') {
      nextTab = (currentTab + 1) % tabs.length;
    } else if (event.key === 'ArrowLeft') {
      nextTab = (currentTab - 1 + tabs.length) % tabs.length;
    } else if (event.key === 'Home') {
      nextTab = 0;
    } else if (event.key === 'End') {
      nextTab = tabs.length - 1;
    }

    if (nextTab !== undefined) {
      event.preventDefault();
      setActiveTab(nextTab);
      document.getElementById(`${tabId}-tab-${nextTab}`)?.focus();
    }
  };

  return (
    <section className="my-3 min-w-0 overflow-hidden rounded-xl border border-white/[0.08] bg-[#101217]">
      <div
        className="flex gap-1 overflow-x-auto border-b border-white/[0.08] px-2 pt-2"
        role="tablist"
        aria-label="Seções da resposta"
        onKeyDown={handleTabKeyDown}
      >
        {tabs.map((tab, index) => (
          <button
            key={`${tab.label}-${index}`}
            id={`${tabId}-tab-${index}`}
            type="button"
            role="tab"
            aria-selected={selectedTab === index}
            aria-controls={`${tabId}-panel`}
            data-index={index}
            tabIndex={selectedTab === index ? 0 : -1}
            onClick={() => setActiveTab(index)}
            className={`shrink-0 rounded-t-lg border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
              selectedTab === index
                ? 'border-primary text-[#F3F4F6]'
                : 'border-transparent text-[#9CA3AF] hover:text-[#E5E7EB]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        id={`${tabId}-panel`}
        role="tabpanel"
        aria-labelledby={`${tabId}-tab-${selectedTab}`}
        className="min-w-0 p-3.5 text-sm"
      >
        <RichMarkdown type="markdown" content={activeContent.content} />
      </div>
    </section>
  );
};
