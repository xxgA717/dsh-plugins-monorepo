window.__ModuleLoader__.load({
  id: 'dsh-workspace-skills',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const ROUTE = '/dsh-workspace-skills'
    const PANEL_ID = 'dsh-workspace-skills'
    const STYLE_ID = 'dsh-workspace-skills-style'
    const NOTE_LIMIT = 4000

    const CSS = `
.dsh-wsk-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  font-size: 14px;
  line-height: 1.6;
}
.dsh-wsk-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  scrollbar-gutter: stable;
}
.dsh-wsk-content {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  max-width: calc(1120px + 2 * clamp(20px, 4vw, 48px));
  min-height: 100%;
  margin: 0 auto;
  padding: 0 clamp(20px, 4vw, 48px) 44px;
}
.dsh-wsk-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding-top: 28px;
  margin-bottom: 18px;
}
[data-platform='darwin'] .dsh-wsk-heading {
  padding-top: calc(28px + var(--dsh-frame-top-clearance, 0px));
}
.dsh-wsk-heading-main {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
}
.dsh-wsk-logo {
  display: grid;
  flex: none;
  place-items: center;
  width: 42px;
  height: 42px;
  color: var(--dsw-alias-state-business-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 22%, transparent);
  border-radius: var(--dsw-radius-md, 10px);
}
.dsh-wsk-heading-text { min-width: 0; }
.dsh-wsk-title {
  margin: 0;
  font-size: 21px;
  font-weight: 600;
  line-height: 30px;
  letter-spacing: -0.01em;
}
.dsh-wsk-subtitle {
  margin: 4px 0 0;
  max-width: 680px;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
  overflow-wrap: anywhere;
}
.dsh-wsk-heading-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding-top: 4px;
}
.dsh-wsk-totals {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: 999px;
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
}
.dsh-wsk-totals strong {
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}
.dsh-wsk-total-sep {
  display: inline-block;
  width: 3px;
  height: 3px;
  background: var(--dsw-alias-label-tertiary);
  border-radius: 50%;
  vertical-align: middle;
}
.dsh-wsk-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  box-sizing: border-box;
  height: 32px;
  padding: 0 12px;
  color: var(--dsw-alias-label-primary);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--dsw-radius-md, 10px);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
}
.dsh-wsk-btn:disabled { cursor: not-allowed; opacity: 0.48; }
.dsh-wsk-btn-secondary {
  background: var(--dsw-alias-bg-layer-1);
  border-color: var(--dsw-alias-border-l3);
}
.dsh-wsk-btn-secondary:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-wsk-btn-primary {
  color: #fff;
  background: var(--dsw-alias-state-business-primary, #4d6bfe);
  border-color: transparent;
}
.dsh-wsk-btn-primary:hover:not(:disabled) { filter: brightness(1.06); }
.dsh-wsk-btn-ghost { color: var(--dsw-alias-label-secondary); }
.dsh-wsk-btn-ghost:hover:not(:disabled) { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }
.dsh-wsk-btn:focus-visible,
.dsh-wsk-search-clear:focus-visible,
.dsh-wsk-banner-close:focus-visible,
.dsh-wsk-filter:focus-visible,
.dsh-wsk-switch:focus-visible,
.dsh-wsk-conv-check:focus-visible,
.dsh-wsk-input:focus-visible,
.dsh-wsk-select:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary, #4d6bfe);
  outline-offset: 2px;
}
.dsh-wsk-spinner {
  width: 13px;
  height: 13px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: dsh-wsk-spin 0.75s linear infinite;
}
@keyframes dsh-wsk-spin { to { transform: rotate(360deg); } }
.dsh-wsk-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}
.dsh-wsk-search {
  position: relative;
  flex: 1 1 260px;
  min-width: 200px;
  max-width: 460px;
}
.dsh-wsk-search > svg {
  position: absolute;
  top: 50%;
  left: 11px;
  color: var(--dsw-alias-label-tertiary);
  transform: translateY(-50%);
  pointer-events: none;
}
.dsh-wsk-input {
  box-sizing: border-box;
  width: 100%;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-md, 10px);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.dsh-wsk-input::placeholder { color: var(--dsw-alias-label-tertiary); }
.dsh-wsk-input:focus {
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 55%, var(--dsw-alias-border-l3));
  outline: none;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 14%, transparent);
}
.dsh-wsk-input:disabled { opacity: 0.6; cursor: not-allowed; }
.dsh-wsk-search .dsh-wsk-input { height: 34px; padding: 0 34px 0 34px; }
.dsh-wsk-search-clear {
  position: absolute;
  top: 50%;
  right: 5px;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  color: var(--dsw-alias-label-tertiary);
  background: transparent;
  border: 0;
  border-radius: 7px;
  cursor: pointer;
  transform: translateY(-50%);
}
.dsh-wsk-search-clear:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }
.dsh-wsk-filters {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  padding: 3px;
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: 10px;
}
.dsh-wsk-filter {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  color: var(--dsw-alias-label-secondary);
  background: transparent;
  border: 0;
  border-radius: 7px;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.dsh-wsk-filter:hover { color: var(--dsw-alias-label-primary); }
.dsh-wsk-filter.is-active {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
}
.dsh-wsk-filter-count {
  min-width: 16px;
  padding: 0 4px;
  color: var(--dsw-alias-label-tertiary);
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent);
  border-radius: 999px;
  font-size: 10px;
  line-height: 16px;
  text-align: center;
}
.dsh-wsk-filter.is-active .dsh-wsk-filter-count { color: var(--dsw-alias-label-secondary); }
.dsh-wsk-filter-meta {
  margin-left: auto;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  white-space: nowrap;
}
.dsh-wsk-banners { display: flex; flex-direction: column; gap: 8px; margin-bottom: 14px; }
.dsh-wsk-banner {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 10px 12px;
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-md, 10px);
  font-size: 13px;
  line-height: 20px;
}
.dsh-wsk-banner-success {
  color: var(--dsw-alias-state-success-primary, #1a7f37);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #1a7f37) 8%, var(--dsw-alias-bg-layer-1));
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #1a7f37) 26%, var(--dsw-alias-border-l3));
}
.dsh-wsk-banner-error {
  color: var(--dsw-alias-state-error-primary, #cf222e);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #cf222e) 8%, var(--dsw-alias-bg-layer-1));
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #cf222e) 26%, var(--dsw-alias-border-l3));
}
.dsh-wsk-banner-warning {
  color: var(--dsw-alias-state-warn-label, #9a6700);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-label, #9a6700) 8%, var(--dsw-alias-bg-layer-1));
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-label, #9a6700) 26%, var(--dsw-alias-border-l3));
}
.dsh-wsk-banner-icon { flex: none; margin-top: 2px; }
.dsh-wsk-banner-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.dsh-wsk-banner-close {
  display: grid;
  flex: none;
  place-items: center;
  width: 24px;
  height: 24px;
  margin: -2px -4px 0 0;
  padding: 0;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
  opacity: 0.75;
}
.dsh-wsk-banner-close:hover { opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent); }
.dsh-wsk-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
  gap: 12px;
  align-items: start;
}
.dsh-wsk-card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-xl, 16px);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
.dsh-wsk-card:not(.is-expanded):hover {
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 24%, var(--dsw-alias-border-l3));
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.05);
}
.dsh-wsk-card.is-expanded {
  grid-column: 1 / -1;
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 28%, var(--dsw-alias-border-l3));
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.06);
}
.dsh-wsk-summary {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  box-sizing: border-box;
  width: 100%;
  margin: 0;
  padding: 11px 16px;
  color: inherit;
  background: transparent;
  border: 0;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dsh-wsk-summary:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 3%, transparent); }
.dsh-wsk-summary:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 62%, transparent);
  outline-offset: -2px;
}
.dsh-wsk-summary-main {
  display: flex;
  flex: 1;
  align-items: baseline;
  gap: 14px;
  min-width: 0;
}
.dsh-wsk-summary-name {
  flex: 0 1 auto;
  max-width: 56%;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  font-size: 14.5px;
  font-weight: 600;
  line-height: 22px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-wsk-summary-note {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-wsk-summary-note.is-empty { color: var(--dsw-alias-label-tertiary); font-style: italic; }
.dsh-wsk-summary-chevron {
  display: grid;
  flex: none;
  place-items: center;
  color: var(--dsw-alias-label-tertiary);
  transition: transform 160ms ease, color 160ms ease;
}
.dsh-wsk-card:not(.is-expanded) {
  height: 260px;
}
.dsh-wsk-card:not(.is-expanded) .dsh-wsk-summary {
  flex: 1 1 auto;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  gap: 0;
  min-height: 0;
  padding: 20px 22px;
}
.dsh-wsk-card.has-summary-action:not(.is-expanded) .dsh-wsk-summary {
  padding: 17px 22px 4px;
}
.dsh-wsk-card.has-summary-action:not(.is-expanded) .dsh-wsk-summary-main {
  gap: 5px;
}
.dsh-wsk-card-actions {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  box-sizing: border-box;
  padding: 0 22px 6px;
}
.dsh-wsk-card:not(.is-expanded) .dsh-wsk-summary-main {
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  width: 100%;
}
.dsh-wsk-card:not(.is-expanded) .dsh-wsk-summary-name {
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  padding-right: 28px;
  font-size: 16px;
  line-height: 24px;
}
.dsh-wsk-card:not(.is-expanded) .dsh-wsk-summary-note {
  display: -webkit-box;
  flex: none;
  width: 100%;
  overflow-wrap: anywhere;
  white-space: normal;
  text-overflow: clip;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  font-size: 13px;
  line-height: 21px;
}
.dsh-wsk-card:not(.is-expanded) .dsh-wsk-summary-desc {
  display: -webkit-box;
  flex: none;
  width: 100%;
  margin-top: 2px;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 21px;
  overflow-wrap: anywhere;
  white-space: normal;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 5;
}
.dsh-wsk-card:not(.is-expanded) .dsh-wsk-summary-desc.is-empty {
  color: var(--dsw-alias-label-tertiary);
  font-style: italic;
}
.dsh-wsk-card:not(.is-expanded) .dsh-wsk-summary-chevron {
  position: absolute;
  top: 20px;
  right: 18px;
}
.dsh-wsk-card.is-expanded .dsh-wsk-summary { background: color-mix(in srgb, var(--dsw-alias-label-primary) 2%, transparent); }
.dsh-wsk-card.is-expanded .dsh-wsk-summary-chevron {
  color: var(--dsw-alias-label-secondary);
  transform: rotate(180deg);
}
.dsh-wsk-details {
  border-top: 1px solid var(--dsw-alias-border-l3);
  animation: dsh-wsk-reveal 150ms ease-out;
}
@keyframes dsh-wsk-reveal {
  from { opacity: 0; transform: translateY(-3px); }
  to { opacity: 1; transform: translateY(0); }
}
.dsh-wsk-card-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px 18px;
}
.dsh-wsk-skill-glyph {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 11%, transparent);
  border-radius: 10px;
}
.dsh-wsk-skill-glyph.is-invalid {
  color: var(--dsw-alias-state-error-primary, #cf222e);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #cf222e) 10%, transparent);
}
.dsh-wsk-card-main { flex: 1; min-width: 0; }
.dsh-wsk-name-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px 8px;
}
.dsh-wsk-skill-name {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
  overflow-wrap: anywhere;
}
.dsh-wsk-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 21px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}
.dsh-wsk-badge-global {
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 12%, transparent);
}
.dsh-wsk-badge-enabled {
  color: var(--dsw-alias-state-success-primary, #1a7f37);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #1a7f37) 11%, transparent);
}
.dsh-wsk-badge-off {
  color: var(--dsw-alias-label-secondary);
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent);
}
.dsh-wsk-badge-warn {
  color: var(--dsw-alias-state-error-primary, #cf222e);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #cf222e) 11%, transparent);
}
.dsh-wsk-badge-file {
  color: var(--dsw-alias-label-secondary);
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent);
}
.dsh-wsk-desc {
  margin: 5px 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
  overflow-wrap: anywhere;
}
.dsh-wsk-desc.is-empty { color: var(--dsw-alias-label-tertiary); font-style: italic; }
.dsh-wsk-translation-mark {
  display: inline-block;
  margin-right: 5px;
  padding: 0 5px;
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 11%, transparent);
  border-radius: 4px;
  font-size: 10.5px;
  font-style: normal;
  font-weight: 600;
  line-height: 17px;
  vertical-align: 1px;
}
.dsh-wsk-desc-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 5px;
}
.dsh-wsk-desc-action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  padding: 2px 7px;
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 18%, transparent);
  border-radius: 6px;
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 18px;
  cursor: pointer;
}
.dsh-wsk-desc-action:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 16%, transparent); }
.dsh-wsk-desc-action:disabled { cursor: wait; opacity: 0.55; }
.dsh-wsk-desc-action:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, #4d6bfe); outline-offset: 2px; }
.dsh-wsk-summary-action {
  padding: 2px 10px;
  font-size: 12px;
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 12%, transparent);
}
.dsh-wsk-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  margin-top: 8px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11.5px;
  line-height: 18px;
}
.dsh-wsk-meta-item { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
.dsh-wsk-meta-item svg { flex: none; }
.dsh-wsk-workspace-chip {
  max-width: 220px;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-wsk-card-tools {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  max-width: 260px;
}
.dsh-wsk-select {
  height: 32px;
  max-width: 150px;
  padding: 0 26px 0 10px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-md, 10px);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  appearance: none;
  background-image: linear-gradient(45deg, transparent 50%, var(--dsw-alias-label-tertiary) 50%), linear-gradient(135deg, var(--dsw-alias-label-tertiary) 50%, transparent 50%);
  background-position: calc(100% - 13px) 13px, calc(100% - 9px) 13px;
  background-repeat: no-repeat;
  background-size: 4px 4px, 4px 4px;
}
.dsh-wsk-select:disabled { opacity: 0.5; cursor: not-allowed; }
.dsh-wsk-select option { color: #1f2329; background-color: #ffffff; }
.dsh-wsk-invalid {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0 18px 12px;
  padding: 9px 11px;
  color: var(--dsw-alias-state-error-primary, #cf222e);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #cf222e) 7%, transparent);
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary, #cf222e) 22%, transparent);
  border-radius: 9px;
  font-size: 12.5px;
  line-height: 19px;
}
.dsh-wsk-invalid svg { flex: none; margin-top: 2px; }
.dsh-wsk-invalid strong { font-weight: 600; }
.dsh-wsk-invalid ul { margin: 2px 0 0; padding-left: 16px; }
.dsh-wsk-body {
  display: grid;
  grid-template-columns: minmax(0, 0.86fr) minmax(0, 1.14fr);
  gap: 0;
  border-top: 1px solid var(--dsw-alias-border-l3);
}
.dsh-wsk-pane { min-width: 0; padding: 14px 18px 16px; }
.dsh-wsk-pane + .dsh-wsk-pane { border-left: 1px solid var(--dsw-alias-border-l3); }
.dsh-wsk-pane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}
.dsh-wsk-pane-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 20px;
}
.dsh-wsk-pane-title svg { color: var(--dsw-alias-label-tertiary); }
.dsh-wsk-char-count {
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-wsk-textarea {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-height: 92px;
  max-height: 220px;
  padding: 9px 10px;
  resize: vertical;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: 9px;
  font: inherit;
  font-size: 13px;
  line-height: 20px;
}
.dsh-wsk-textarea::placeholder { color: var(--dsw-alias-label-tertiary); }
.dsh-wsk-textarea:focus {
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 55%, var(--dsw-alias-border-l3));
  outline: none;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 14%, transparent);
}
.dsh-wsk-textarea:disabled { opacity: 0.62; cursor: not-allowed; }
.dsh-wsk-note-hint {
  margin: 7px 0 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11.5px;
  line-height: 17px;
}
.dsh-wsk-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 10px;
  background: var(--dsw-alias-bg-base);
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: 9px;
}
.dsh-wsk-switch-text { min-width: 0; }
.dsh-wsk-switch-title {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
}
.dsh-wsk-switch-title svg { color: var(--dsw-alias-state-business-primary, #4d6bfe); }
.dsh-wsk-switch-hint {
  margin: 1px 0 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11.5px;
  line-height: 17px;
}
.dsh-wsk-switch {
  position: relative;
  flex: none;
  width: 38px;
  height: 22px;
  padding: 0;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent);
  border: 0;
  border-radius: 999px;
  cursor: pointer;
  transition: background-color 0.16s ease, opacity 0.16s ease;
}
.dsh-wsk-switch::after {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 16px;
  height: 16px;
  background: #fff;
  border-radius: 50%;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  content: '';
  transition: transform 0.16s ease;
}
.dsh-wsk-switch[aria-checked='true'] { background: var(--dsw-alias-state-business-primary, #4d6bfe); }
.dsh-wsk-switch[aria-checked='true']::after { transform: translateX(16px); }
.dsh-wsk-switch:disabled { opacity: 0.5; cursor: not-allowed; }
.dsh-wsk-mode {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 8px 0 0;
  padding: 7px 9px;
  color: var(--dsw-alias-label-secondary);
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent);
  border-radius: 8px;
  font-size: 11.5px;
  line-height: 17px;
}
.dsh-wsk-mode svg { flex: none; margin-top: 1px; color: var(--dsw-alias-label-tertiary); }
.dsh-wsk-mode.is-global {
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 8%, transparent);
}
.dsh-wsk-mode.is-global svg { color: inherit; }
.dsh-wsk-scope-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
.dsh-wsk-scope-toolbar .dsh-wsk-input { flex: 1 1 140px; height: 30px; padding: 0 9px; font-size: 12px; }
.dsh-wsk-reset {
  height: 30px;
  padding: 0 9px;
  color: var(--dsw-alias-label-secondary);
  background: transparent;
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: 8px;
  font: inherit;
  font-size: 11.5px;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-wsk-reset:hover:not(:disabled) { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }
.dsh-wsk-reset:disabled { opacity: 0.45; cursor: not-allowed; }
.dsh-wsk-reset:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, #4d6bfe); outline-offset: 2px; }
.dsh-wsk-conv-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 188px;
  margin-top: 8px;
  padding: 3px;
  overflow: auto;
  background: var(--dsw-alias-bg-base);
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: 9px;
  scrollbar-gutter: stable;
}
.dsh-wsk-conv {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 7px;
  border-radius: 7px;
  cursor: pointer;
  transition: background-color 0.12s ease;
}
.dsh-wsk-conv:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-wsk-conv.is-disabled { cursor: not-allowed; opacity: 0.72; }
.dsh-wsk-conv-check {
  flex: none;
  width: 15px;
  height: 15px;
  margin: 2px 0 0;
  accent-color: var(--dsw-alias-state-business-primary, #4d6bfe);
  cursor: inherit;
}
.dsh-wsk-conv-text { flex: 1; min-width: 0; }
.dsh-wsk-conv-title {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  font-weight: 500;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.dsh-wsk-conv-sub {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 7px;
  margin-top: 1px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 16px;
}
.dsh-wsk-live-dot {
  display: inline-block;
  width: 5px;
  height: 5px;
  margin-right: 3px;
  background: var(--dsw-alias-state-success-primary, #1a7f37);
  border-radius: 50%;
  vertical-align: 1px;
}
.dsh-wsk-conv-empty {
  padding: 14px 8px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  text-align: center;
}
.dsh-wsk-stale {
  margin: 6px 0 0;
  color: var(--dsw-alias-state-warn-label, #9a6700);
  font-size: 11px;
  line-height: 16px;
}
.dsh-wsk-card-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 18px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 2.5%, var(--dsw-alias-bg-layer-1));
  border-top: 1px solid var(--dsw-alias-border-l3);
}
.dsh-wsk-dirty {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11.5px;
  line-height: 18px;
}
.dsh-wsk-dirty.is-dirty { color: var(--dsw-alias-state-warn-label, #9a6700); font-weight: 500; }
.dsh-wsk-dirty-dot {
  width: 6px;
  height: 6px;
  background: currentColor;
  border-radius: 50%;
}
.dsh-wsk-foot-actions { display: inline-flex; align-items: center; gap: 8px; }
.dsh-wsk-state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 54px 24px;
  text-align: center;
  background: var(--dsw-alias-bg-layer-1);
  border: 1px dashed var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-xl, 14px);
}
.dsh-wsk-state-icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  color: var(--dsw-alias-label-tertiary);
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent);
  border-radius: 12px;
}
.dsh-wsk-state-icon.is-error { color: var(--dsw-alias-state-error-primary, #cf222e); background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #cf222e) 9%, transparent); }
.dsh-wsk-state-title { margin: 4px 0 0; color: var(--dsw-alias-label-primary); font-size: 15px; font-weight: 600; }
.dsh-wsk-state-body { max-width: 460px; margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; overflow-wrap: anywhere; }
.dsh-wsk-skeletons { display: flex; flex-direction: column; gap: 14px; }
.dsh-wsk-skeleton {
  padding: 18px;
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-xl, 14px);
}
.dsh-wsk-skel {
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent);
  border-radius: 7px;
  animation: dsh-wsk-pulse 1.4s ease-in-out infinite;
}
@keyframes dsh-wsk-pulse { 0%, 100% { opacity: 0.45; } 50% { opacity: 0.9; } }
.dsh-wsk-footnote {
  margin: 18px 2px 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11.5px;
  line-height: 18px;
}
.dsh-wsk-overlay {
  position: fixed;
  z-index: 1000;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(15, 18, 24, 0.48);
  backdrop-filter: blur(2px);
}
.dsh-wsk-modal {
  box-sizing: border-box;
  width: min(460px, 100%);
  max-height: calc(100vh - 40px);
  padding: 20px;
  overflow: auto;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base));
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-xl, 16px);
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.28);
}
.dsh-wsk-modal-head { display: flex; align-items: flex-start; gap: 11px; }
.dsh-wsk-modal-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 12%, transparent);
  border-radius: 10px;
}
.dsh-wsk-modal-titles { flex: 1; min-width: 0; }
.dsh-wsk-modal-title { margin: 0; font-size: 16px; font-weight: 600; line-height: 24px; }
.dsh-wsk-modal-desc { margin: 4px 0 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; overflow-wrap: anywhere; }
.dsh-wsk-modal-path {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 14px 0 0;
  padding: 10px 12px;
  background: var(--dsw-alias-bg-base);
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: 9px;
  font-size: 12.5px;
  line-height: 19px;
}
.dsh-wsk-modal-path-row { display: flex; align-items: flex-start; gap: 8px; min-width: 0; }
.dsh-wsk-modal-path-label { flex: none; min-width: 36px; color: var(--dsw-alias-label-tertiary); }
.dsh-wsk-modal-path-value { min-width: 0; font-weight: 500; overflow-wrap: anywhere; }
.dsh-wsk-modal-note { margin: 11px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 19px; }
.dsh-wsk-modal-error {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin-top: 11px;
  padding: 8px 10px;
  color: var(--dsw-alias-state-error-primary, #cf222e);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #cf222e) 8%, transparent);
  border-radius: 8px;
  font-size: 12.5px;
  line-height: 19px;
  overflow-wrap: anywhere;
}
.dsh-wsk-modal-error svg { flex: none; margin-top: 2px; }
.dsh-wsk-modal-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 18px;
}
@media (max-width: 920px) {
  .dsh-wsk-body { grid-template-columns: minmax(0, 1fr); }
  .dsh-wsk-pane + .dsh-wsk-pane { border-top: 1px solid var(--dsw-alias-border-l3); border-left: 0; }
  .dsh-wsk-card-head { flex-wrap: wrap; }
  .dsh-wsk-card-tools { flex-basis: 100%; max-width: none; justify-content: flex-start; padding-left: 48px; }
}
@media (max-width: 620px) {
  .dsh-wsk-content { padding-bottom: 32px; }
  .dsh-wsk-heading { padding-top: 20px; }
  .dsh-wsk-title { font-size: 19px; }
  .dsh-wsk-toolbar { align-items: stretch; }
  .dsh-wsk-search { max-width: none; }
  .dsh-wsk-filter-meta { flex-basis: 100%; margin-left: 0; }
  .dsh-wsk-summary { gap: 8px; padding: 11px 14px; }
  .dsh-wsk-summary-main { gap: 10px; }
  .dsh-wsk-summary-name { max-width: 50%; font-size: 14px; }
  .dsh-wsk-summary-note { font-size: 12px; }
  .dsh-wsk-card-head { padding: 14px 14px 12px; gap: 10px; }
  .dsh-wsk-card-tools { padding-left: 0; }
  .dsh-wsk-pane { padding: 12px 14px 14px; }
  .dsh-wsk-card-foot { padding: 10px 14px; }
  .dsh-wsk-invalid { margin-left: 14px; margin-right: 14px; }
  .dsh-wsk-select { max-width: 140px; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-wsk-page *,
  .dsh-wsk-page *::before,
  .dsh-wsk-page *::after { animation-duration: 0.001ms !important; transition-duration: 0.001ms !important; }
}
`

    const STRINGS = {
      zh: {
        panel: '技能',
        title: '技能',
        subtitle: '每个技能单独列出，工作区技能与用户级技能都在这里。可为它选择生效的工作区、设为全局，或记录只保存在本机的备注。',
        refresh: '刷新',
        refreshing: '刷新中…',
        searchPlaceholder: '搜索技能、工作区或备注…',
        filterAll: '全部',
        filterEnabled: '已启用',
        filterGlobal: '全局',
        filterOff: '未启用',
        filterMeta: (shown, total) => `显示 ${shown} / ${total} 个技能`,
        totalsSkills: (n) => `${n} 个技能`,
        totalsEnabled: (n) => `${n} 个已启用`,
        totalsGlobals: (n) => `${n} 个全局`,
        totalsWorkspaces: (n) => `${n} 个工作区`,
        loading: '正在读取技能…',
        loadErrorTitle: '读取技能列表失败',
        retry: '重试',
        settingsUnavailable: '无法保存设置：未找到 DSH 配置目录。当前只能查看技能。',
        noSkillsTitle: '还没有发现技能',
        noSkillsHint: '把技能放到工作区的 .dsh/skills，或用户目录的 .dsh/skills、.agents/skills 后，点击刷新。',
        noMatchTitle: '没有匹配的技能',
        noMatchHint: '换个关键词或筛选条件试试。',
        clearFilters: '清除筛选',
        descEmpty: '这个技能没有填写描述。',
        translateAll: '翻译全部',
        translateAllHint: '把英文技能描述翻译成中文，并把译文缓存到本机。',
        allTranslatedHint: '所有需要翻译的英文描述都已翻译。',
        translating: '翻译中…',
        translationProgress: (done, total) => `翻译中 ${done}/${total}`,
        translate: '翻译',
        translationMark: '译',
        showOriginal: '显示原文',
        showTranslation: '显示中文',
        translatedToast: (name) => `已翻译「${name}」的描述。`,
        translationCacheWarning: '译文已显示，但未能保存到本机缓存，重启后可能需要重新翻译。',
        badgeGlobal: '全局',
        badgeInvalid: '元数据无效',
        badgeFile: '单文件',
        badgeEnabled: (n) => `已启用 · ${n} 个工作区`,
        badgeOff: '未启用',
        badgeInvalidOff: '不可启用',
        metaFiles: (n) => `${n} 个文件`,
        metaUpdated: (date) => `更新于 ${date}`,
        metaWorkspaceMissing: '工作区目录不存在',
        movePlaceholder: '移动到…',
        moveButton: '移动',
        moveSelectAria: (name) => `为「${name}」选择目标工作区`,
        moveTitle: '移动技能',
        moveDesc: (name) => `将「${name}」移动到另一个工作区？`,
        moveFrom: '从',
        moveTo: '到',
        moveNote: '技能文件、备注和工作区分配会一起迁移；勾选的工作区和全局开关保持不变。',
        confirmMove: '确认移动',
        moving: '移动中…',
        cancel: '取消',
        movedToast: (name, target) => `已将「${name}」移动到「${target}」。`,
        movedSettingsWarning: '技能已移动，但它的备注和工作区分配未能保存。',
        savedToast: (name) => `已保存「${name}」的设置。`,
        invalidTitle: '这个技能的元数据需要修复：',
        invalidScopeHint: '修复 SKILL.md 的元数据后，才能把这个技能分配到工作区或设为全局。',
        noNote: '暂无备注',
        notesLabel: '备注',
        notesPlaceholder: '记录这个技能的用途、注意事项或使用场景…',
        notesHint: '只保存在本机插件数据中，不会写入 SKILL.md。',
        scopeLabel: '适用工作区',
        globalTitle: '全局启用',
        globalHint: '在所有工作区自动启用，包括以后新建或加入的工作区。',
        convTitle: '指定工作区',
        convFilterPlaceholder: '筛选工作区…',
        convEmpty: '没有可选的工作区。',
        convNoMatch: '没有匹配的工作区。',
        modeGlobal: '已设为全局：所有现有和以后新建的工作区都可以使用这个技能。',
        modeLocal: (ws) => `默认跟随技能所在工作区：在「${ws}」中启用。`,
        modeUserDefault: '默认启用：所有工作区都可以使用；可在下方限定到部分工作区。',
        modeCustom: '已自定义：仅在勾选的工作区中可用；其他工作区不会自动启用。',
        modeNone: '已自定义：未勾选任何工作区，因此不会在任何工作区中启用。',
        resetDefault: '恢复默认（仅所在工作区）',
        resetUserDefault: '恢复默认（全部工作区）',
        staleSelected: (n) => `另有 ${n} 个已保存的工作区已不在列表中（可能已被移除）。`,
        dirty: '有未保存的更改',
        synced: '设置已同步',
        revert: '撤销更改',
        save: '保存设置',
        saving: '保存中…',
        saveUnavailable: '当前无法保存',
        footnote: '设置保存在本机 DSH 配置目录的插件数据中（plugin-data/dsh-workspace-skills/settings.json）。工作区技能位于各自工作区的 .dsh/skills；用户级技能位于 ~/.dsh/skills 与 ~/.agents/skills（遵循 DSH_HOME、DSH_AGENTS_HOME）。',
        errors: {
          BAD_REQUEST: '请求格式不正确。',
          UNKNOWN_WORKSPACE: '找不到指定的工作区，可能已被移除。',
          SOURCE_MISSING: '该工作区的目录不存在。',
          NOT_FOUND: '该技能已不存在，可能已被移动或删除。',
          SKILL_INVALID: '该技能的元数据无效，修复前不能启用。',
          SKILL_CONFLICT: '同一工作区里不能同时启用两个同名技能，请先取消另一个技能的启用。',
          SETTINGS_UNAVAILABLE: '无法保存设置：找不到 DSH 配置目录。',
          SETTINGS_SAVE_FAILED: '保存技能设置失败，请检查磁盘空间和文件权限。',
          INVALID_NOTE: '备注必须是文本。',
          NOTE_TOO_LONG: '备注不能超过 4000 个字符。',
          INVALID_GLOBAL: '全局对话开关的值无效。',
          INVALID_WORKSPACES: '工作区列表格式不正确。',
          TOO_MANY_WORKSPACES: '一次最多指定 500 个工作区。',
          NAME_CONFLICT: '目标工作区已存在同名条目。',
          SKILL_NAME_CONFLICT: '目标工作区已有同名技能，移动后会重名。',
          TARGET_MISSING: '目标工作区的目录不存在。',
          NOTHING_TO_TRANSLATE: '这个技能没有需要翻译的英文描述。',
          TRANSLATION_TIMEOUT: '翻译服务响应超时，请稍后重试。',
          TRANSLATION_FAILED: '翻译服务暂时不可用，请稍后重试。',
          TRANSLATION_UNAVAILABLE: '暂时无法连接翻译服务，请检查网络后重试。',
          TRANSLATION_INVALID_RESPONSE: '翻译服务返回了无法识别的内容。',
          TRANSLATION_TOO_LONG: '描述过长，暂时无法翻译。',
          GENERIC: '操作失败，请稍后重试。',
        },
        networkError: '无法连接到 DSH 服务，请稍后重试。',
      },
      en: {
        panel: 'Skills',
        title: 'Skills',
        subtitle: 'Every skill is listed on its own, including workspace and user-level skills. Choose which workspaces can use it, make it global, or keep a local note.',
        refresh: 'Refresh',
        refreshing: 'Refreshing…',
        searchPlaceholder: 'Search skills, workspaces, or notes…',
        filterAll: 'All',
        filterEnabled: 'Enabled',
        filterGlobal: 'Global',
        filterOff: 'Off',
        filterMeta: (shown, total) => `Showing ${shown} of ${total} skills`,
        totalsSkills: (n) => `${n} skills`,
        totalsEnabled: (n) => `${n} enabled`,
        totalsGlobals: (n) => `${n} global`,
        totalsWorkspaces: (n) => `${n} workspace${n === 1 ? '' : 's'}`,
        loading: 'Loading skills…',
        loadErrorTitle: 'Could not load skills',
        retry: 'Retry',
        settingsUnavailable: 'Settings cannot be saved because the DSH profile directory was not found. Viewing only.',
        noSkillsTitle: 'No skills found yet',
        noSkillsHint: 'Place a skill under a workspace .dsh/skills folder, or a user-level .dsh/skills or .agents/skills folder, then refresh.',
        noMatchTitle: 'No matching skills',
        noMatchHint: 'Try another search term or filter.',
        clearFilters: 'Clear filters',
        descEmpty: 'No description provided.',
        translateAll: 'Translate all',
        translateAllHint: 'Translate English skill descriptions into Chinese and cache the translations locally.',
        allTranslatedHint: 'All English descriptions that need translation have been translated.',
        translating: 'Translating…',
        translationProgress: (done, total) => `Translating ${done}/${total}`,
        translate: 'Translate',
        translationMark: 'ZH',
        showOriginal: 'Show original',
        showTranslation: 'Show Chinese',
        translatedToast: (name) => `Translated the description of “${name}”.`,
        translationCacheWarning: 'The translation is shown, but it could not be cached locally and may need to be fetched again after a restart.',
        badgeGlobal: 'Global',
        badgeInvalid: 'Invalid metadata',
        badgeFile: 'Single file',
        badgeEnabled: (n) => `Enabled · ${n} workspace${n === 1 ? '' : 's'}`,
        badgeOff: 'Off',
        badgeInvalidOff: 'Unavailable',
        metaFiles: (n) => `${n} file${n === 1 ? '' : 's'}`,
        metaUpdated: (date) => `Updated ${date}`,
        metaWorkspaceMissing: 'Workspace folder missing',
        movePlaceholder: 'Move to…',
        moveButton: 'Move',
        moveSelectAria: (name) => `Choose a destination workspace for ${name}`,
        moveTitle: 'Move skill',
        moveDesc: (name) => `Move “${name}” to another workspace?`,
        moveFrom: 'From',
        moveTo: 'To',
        moveNote: 'The skill files, note, and workspace assignment move together; checked workspaces and the global switch stay as they are.',
        confirmMove: 'Move skill',
        moving: 'Moving…',
        cancel: 'Cancel',
        movedToast: (name, target) => `Moved “${name}” to “${target}”.`,
        movedSettingsWarning: 'The skill moved, but its note and workspace assignment could not be saved.',
        savedToast: (name) => `Saved settings for “${name}”.`,
        invalidTitle: 'This skill needs metadata fixes:',
        invalidScopeHint: 'Fix the SKILL.md metadata before assigning this skill to workspaces or making it global.',
        noNote: 'No note yet',
        notesLabel: 'Notes',
        notesPlaceholder: 'Record what this skill is for, caveats, or when to use it…',
        notesHint: 'Stored only in local plugin data, never written into SKILL.md.',
        scopeLabel: 'Workspaces',
        globalTitle: 'Enable globally',
        globalHint: 'Automatically enable in every workspace, including workspaces added later.',
        convTitle: 'Specific workspaces',
        convFilterPlaceholder: 'Filter workspaces…',
        convEmpty: 'No workspaces available.',
        convNoMatch: 'No workspaces match this filter.',
        modeGlobal: 'Global is on: every existing and future workspace can use this skill.',
        modeLocal: (ws) => `Following the skill’s own workspace: enabled in “${ws}”.`,
        modeUserDefault: 'Enabled by default: available in every workspace; narrow it to selected workspaces below.',
        modeCustom: 'Custom selection: available only in checked workspaces; other workspaces will not enable it automatically.',
        modeNone: 'Custom selection: no workspaces are checked, so this skill will not be enabled in any workspace.',
        resetDefault: 'Reset to own workspace only',
        resetUserDefault: 'Reset to all workspaces',
        staleSelected: (n) => `${n} saved workspace${n === 1 ? ' is' : 's are'} no longer listed (it may have been removed).`,
        dirty: 'Unsaved changes',
        synced: 'Settings in sync',
        revert: 'Discard changes',
        save: 'Save settings',
        saving: 'Saving…',
        saveUnavailable: 'Saving unavailable',
        footnote: 'Settings live in local DSH plugin data (plugin-data/dsh-workspace-skills/settings.json). Workspace skills live in each workspace .dsh/skills folder; user-level skills live in ~/.dsh/skills and ~/.agents/skills (honoring DSH_HOME and DSH_AGENTS_HOME).',
        errors: {
          BAD_REQUEST: 'The request is malformed.',
          UNKNOWN_WORKSPACE: 'The workspace could not be found.',
          SOURCE_MISSING: 'The workspace folder does not exist.',
          NOT_FOUND: 'The skill no longer exists; it may have been moved or deleted.',
          SKILL_INVALID: 'This skill has invalid metadata and cannot be enabled until it is fixed.',
          SKILL_CONFLICT: 'Two skills with the same name cannot be enabled in the same workspace. Disable the other one first.',
          SETTINGS_UNAVAILABLE: 'Settings cannot be saved because the DSH profile directory was not found.',
          SETTINGS_SAVE_FAILED: 'Could not save settings. Check disk space and file permissions.',
          INVALID_NOTE: 'The note must be text.',
          NOTE_TOO_LONG: 'The note cannot exceed 4000 characters.',
          INVALID_GLOBAL: 'The global switch value is invalid.',
          INVALID_WORKSPACES: 'The workspace list is malformed.',
          TOO_MANY_WORKSPACES: 'At most 500 workspaces can be selected at once.',
          NAME_CONFLICT: 'The destination workspace already has an entry with this name.',
          SKILL_NAME_CONFLICT: 'The destination workspace already has a skill with this name.',
          TARGET_MISSING: 'The destination workspace folder does not exist.',
          NOTHING_TO_TRANSLATE: 'This skill has no English description to translate.',
          TRANSLATION_TIMEOUT: 'The translation service timed out. Please try again.',
          TRANSLATION_FAILED: 'The translation service is temporarily unavailable. Please try again.',
          TRANSLATION_UNAVAILABLE: 'Could not reach the translation service. Check your network and try again.',
          TRANSLATION_INVALID_RESPONSE: 'The translation service returned an unrecognized response.',
          TRANSLATION_TOO_LONG: 'This description is too long to translate right now.',
          GENERIC: 'The operation failed. Please try again.',
        },
        networkError: 'Could not reach the DSH service. Please try again.',
      },
    }

    function currentLang() {
      const value = typeof document !== 'undefined' && document.documentElement ? document.documentElement.lang : ''
      return String(value || '').toLowerCase().startsWith('en') ? 'en' : 'zh'
    }

    function copyForDocument() {
      return STRINGS[currentLang()]
    }

    function Icon({ size = 18, children }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: false,
        },
        children,
      )
    }

    function SkillsIcon({ size = 18 }) {
      return h(
        Icon,
        { size },
        h('path', { d: 'M12 3 3 7.5 12 12l9-4.5L12 3Z' }),
        h('path', { d: 'm3 12 9 4.5 9-4.5' }),
        h('path', { d: 'm3 16.5 9 4.5 9-4.5' }),
      )
    }

    function RefreshIcon({ size = 15 }) {
      return h(Icon, { size }, h('path', { d: 'M20 11a8 8 0 1 0 .5 4' }), h('path', { d: 'M20 4v7h-7' }))
    }

    function TranslateIcon({ size = 15 }) {
      return h(
        Icon,
        { size },
        h('path', { d: 'M4 5h9M8.5 3v2' }),
        h('path', { d: 'M6 5c.6 3.2 2.8 6 6 7.5M11.5 5c-.8 3.3-3 6.1-6.5 7.8' }),
        h('path', { d: 'm12 20 4-10 4 10M13.4 16.5h5.2' }),
      )
    }

    function SearchIcon({ size = 15 }) {
      return h(Icon, { size }, h('circle', { cx: 11, cy: 11, r: 7 }), h('path', { d: 'm20 20-3.2-3.2' }))
    }

    function CloseIcon({ size = 15 }) {
      return h(Icon, { size }, h('path', { d: 'M6 6l12 12M18 6 6 18' }))
    }

    function CheckIcon({ size = 15 }) {
      return h(Icon, { size }, h('path', { d: 'm5 12 4.5 4.5L19 7' }))
    }

    function AlertIcon({ size = 16 }) {
      return h(
        Icon,
        { size },
        h('path', { d: 'M12 3.5 2.8 19.5h18.4L12 3.5Z' }),
        h('path', { d: 'M12 9.5v4.5' }),
        h('path', { d: 'M12 17h.01' }),
      )
    }

    function InfoIcon({ size = 14 }) {
      return h(Icon, { size }, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M12 11v5' }), h('path', { d: 'M12 8h.01' }))
    }

    function FolderIcon({ size = 14 }) {
      return h(Icon, { size }, h('path', { d: 'M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h7A1.5 1.5 0 0 1 19 10v7a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 3 17V7.5Z' }))
    }

    function GlobeIcon({ size = 14 }) {
      return h(
        Icon,
        { size },
        h('circle', { cx: 12, cy: 12, r: 9 }),
        h('path', { d: 'M3 12h18' }),
        h('path', { d: 'M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z' }),
      )
    }

    function NoteIcon({ size = 15 }) {
      return h(
        Icon,
        { size },
        h('path', { d: 'M5 4.5h9l5 5V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19V6a1.5 1.5 0 0 1 0-1.5Z' }),
        h('path', { d: 'M14 4.5V10h5' }),
        h('path', { d: 'M8.5 13.5h7M8.5 17h5' }),
      )
    }

    function SkillGlyph({ size = 19 }) {
      return h(
        Icon,
        { size },
        h('path', { d: 'M12 3 3.5 7.5 12 12l8.5-4.5L12 3Z' }),
        h('path', { d: 'M6 11v5.5L12 20l6-3.5V11' }),
        h('path', { d: 'M12 12v8' }),
      )
    }

    function ArrowRightIcon({ size = 15 }) {
      return h(Icon, { size }, h('path', { d: 'M5 12h14' }), h('path', { d: 'm13 6 6 6-6 6' }))
    }

    function ChevronDownIcon({ size = 16 }) {
      return h(Icon, { size }, h('path', { d: 'm6 9 6 6 6-6' }))
    }

    function normalizeWorkspaces(value) {
      return Array.isArray(value) ? [...value] : null
    }

    function draftOf(skill) {
      return {
        note: typeof skill.note === 'string' ? skill.note : '',
        global: skill.global === true,
        workspaces: normalizeWorkspaces(skill.workspaces),
      }
    }

    function signature(value) {
      return JSON.stringify([value.note, value.global === true, value.workspaces])
    }

    function hasTranslation(skill) {
      return Boolean(skill && skill.descriptionTranslation && typeof skill.descriptionTranslation.text === 'string' && skill.descriptionTranslation.text.trim())
    }

    function needsTranslation(skill) {
      return Boolean(skill && skill.translationNeeded === true && !hasTranslation(skill))
    }

    function workspacesEqual(left, right) {
      return JSON.stringify(normalizeWorkspaces(left)) === JSON.stringify(normalizeWorkspaces(right))
    }

    function formatBytes(bytes) {
      const value = Number(bytes) || 0
      if (value < 1024) return `${value} B`
      if (value < 1024 * 1024) return `${(value / 1024).toFixed(value < 10 * 1024 ? 1 : 0)} KB`
      return `${(value / (1024 * 1024)).toFixed(1)} MB`
    }

    function formatDate(value, lang) {
      if (!value) return '—'
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return '—'
      try {
        return date.toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric' })
      } catch {
        return date.toISOString().slice(0, 10)
      }
    }

    function checkedForDraft(draft, skill, workspace) {
      if (draft.global) return true
      if (Array.isArray(draft.workspaces)) return draft.workspaces.includes(workspace.id)
      if (skill.userLevel) return true
      return workspace.id === skill.workspaceId
    }

    function previewCount(draft, skill, workspaces) {
      if (draft.global) return workspaces.length
      const visible = new Set(workspaces.map((workspace) => workspace.id))
      if (Array.isArray(draft.workspaces)) return draft.workspaces.filter((id) => visible.has(id)).length
      if (skill.userLevel) return visible.size
      return visible.has(skill.workspaceId) ? 1 : 0
    }

    async function requestJson(url, options = {}) {
      const headers = { ...(options.headers || {}) }
      if (options.body !== undefined && !headers['content-type']) headers['content-type'] = 'application/json'
      let response
      try {
        response = await fetch(url, { ...options, headers, cache: 'no-store' })
      } catch (error) {
        const wrapped = new Error(error && error.message ? error.message : 'Network error')
        wrapped.network = true
        throw wrapped
      }
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok || (payload && payload.ok === false)) {
        const error = new Error((payload && payload.message) || `HTTP ${response.status}`)
        error.code = payload && payload.code
        error.status = response.status
        throw error
      }
      return payload
    }

    function describeError(error, t, lang) {
      if (error && error.code && t.errors[error.code]) return t.errors[error.code]
      if (error && error.network) return t.networkError
      if (lang === 'zh' && error && error.message) return error.message
      return t.errors.GENERIC
    }

    function Banner({ banner, onClose, t }) {
      if (!banner) return null
      const tone = banner.type === 'success' ? 'success' : banner.type === 'warning' ? 'warning' : 'error'
      return h(
        'div',
        { className: `dsh-wsk-banner dsh-wsk-banner-${tone}`, role: tone === 'error' ? 'alert' : 'status' },
        h('span', { className: 'dsh-wsk-banner-icon' }, tone === 'success' ? h(CheckIcon, { size: 16 }) : tone === 'warning' ? h(AlertIcon, { size: 16 }) : h(AlertIcon, { size: 16 })),
        h('span', { className: 'dsh-wsk-banner-text' }, banner.text),
        onClose
          ? h('button', { type: 'button', className: 'dsh-wsk-banner-close', onClick: onClose, 'aria-label': t.cancel }, h(CloseIcon, { size: 14 }))
          : null,
      )
    }

    function SkeletonList() {
      return h(
        'div',
        { className: 'dsh-wsk-skeletons', 'aria-hidden': true },
        [0, 1, 2].map((index) =>
          h(
            'div',
            { key: index, className: 'dsh-wsk-skeleton' },
            h('div', { className: 'dsh-wsk-skel', style: { width: '28%', height: 16, marginBottom: 10 } }),
            h('div', { className: 'dsh-wsk-skel', style: { width: '72%', height: 11, marginBottom: 18 } }),
            h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 } },
              h('div', { className: 'dsh-wsk-skel', style: { height: 82 } }),
              h('div', { className: 'dsh-wsk-skel', style: { height: 82 } }),
            ),
          ),
        ),
      )
    }

    function MoveDialog({ request, busy, error, onCancel, onConfirm, t, lang }) {
      const cancelRef = useRef(null)
      const confirmRef = useRef(null)
      const dialogRef = useRef(null)
      const busyRef = useRef(busy)
      busyRef.current = busy
      const cancelRefCallback = useRef(onCancel)
      cancelRefCallback.current = onCancel
      useEffect(() => {
        if (!request) return undefined
        const previous = typeof document !== 'undefined' ? document.activeElement : null
        const focusTimer = setTimeout(() => {
          try {
            if (cancelRef.current) cancelRef.current.focus()
          } catch {
            // Focus is optional.
          }
        }, 0)
        function onKeyDown(event) {
          if (event.key === 'Escape') {
            if (!busyRef.current) cancelRefCallback.current()
            return
          }
          if (event.key !== 'Tab') return
          const root = dialogRef.current
          if (!root || typeof root.querySelectorAll !== 'function') return
          const focusable = Array.from(root.querySelectorAll('button, select, input, textarea, [tabindex]:not([tabindex="-1"])')).filter((node) => !node.disabled)
          if (focusable.length === 0) return
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          clearTimeout(focusTimer)
          document.removeEventListener('keydown', onKeyDown, true)
          try {
            if (previous && typeof previous.focus === 'function') previous.focus()
          } catch {
            // Restoring focus is optional.
          }
        }
      }, [request])

      if (!request) return null
      const { skill, target } = request
      const name = skill.name || skill.declaredName || skill.entry
      return h(
        'div',
        {
          className: 'dsh-wsk-overlay',
          role: 'presentation',
          onMouseDown: (event) => {
            if (event.target === event.currentTarget && !busy) onCancel()
          },
        },
        h(
          'div',
          { className: 'dsh-wsk-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dsh-wsk-move-title', ref: dialogRef },
          h(
            'div',
            { className: 'dsh-wsk-modal-head' },
            h('div', { className: 'dsh-wsk-modal-icon' }, h(ArrowRightIcon, { size: 18 })),
            h(
              'div',
              { className: 'dsh-wsk-modal-titles' },
              h('h2', { id: 'dsh-wsk-move-title', className: 'dsh-wsk-modal-title' }, t.moveTitle),
              h('p', { className: 'dsh-wsk-modal-desc' }, t.moveDesc(name)),
            ),
          ),
          h(
            'div',
            { className: 'dsh-wsk-modal-path' },
            h('div', { className: 'dsh-wsk-modal-path-row' }, h('span', { className: 'dsh-wsk-modal-path-label' }, t.moveFrom), h('span', { className: 'dsh-wsk-modal-path-value' }, skill.workspaceTitle || skill.workspaceId)),
            h('div', { className: 'dsh-wsk-modal-path-row' }, h('span', { className: 'dsh-wsk-modal-path-label' }, t.moveTo), h('span', { className: 'dsh-wsk-modal-path-value' }, target.title || target.id)),
          ),
          h('p', { className: 'dsh-wsk-modal-note' }, t.moveNote),
          error ? h('div', { className: 'dsh-wsk-modal-error', role: 'alert' }, h(AlertIcon, { size: 15 }), h('span', null, error)) : null,
          h(
            'div',
            { className: 'dsh-wsk-modal-actions' },
            h('button', { type: 'button', className: 'dsh-wsk-btn dsh-wsk-btn-secondary', ref: cancelRef, onClick: () => { if (!busy) onCancel() }, disabled: busy }, t.cancel),
            h(
              'button',
              { type: 'button', className: 'dsh-wsk-btn dsh-wsk-btn-primary', ref: confirmRef, onClick: onConfirm, disabled: busy },
              busy ? h('span', { className: 'dsh-wsk-spinner', 'aria-hidden': true }) : h(ArrowRightIcon, { size: 15 }),
              h('span', null, busy ? t.moving : t.confirmMove),
            ),
          ),
        ),
      )
    }

    function SkillCard({ skill, workspaces, settingsAvailable, t, lang, onMoveRequest, onSaved, onError, moveBusy, onTranslate, translating, translatingAll }) {
      const [draft, setDraft] = useState(() => draftOf(skill))
      const [saving, setSaving] = useState(false)
      const [wsQuery, setWsQuery] = useState('')
      const [moveTarget, setMoveTarget] = useState('')
      const [expanded, setExpanded] = useState(false)
      const [showOriginal, setShowOriginal] = useState(false)
      const serverSig = signature(draftOf(skill))
      useEffect(() => {
        setDraft(draftOf(skill))
        setSaving(false)
      }, [serverSig])

      const valid = skill.valid !== false
      const editable = settingsAvailable && !saving
      const canAssign = editable && valid
      const name = skill.name || skill.declaredName || skill.entry
      const notePreview = typeof skill.note === 'string' ? skill.note.trim() : ''
      const description = typeof skill.description === 'string' ? skill.description.trim() : ''
      const translatedDescription = hasTranslation(skill) ? skill.descriptionTranslation.text.trim() : ''
      const showingTranslation = Boolean(translatedDescription) && !showOriginal
      const shownDescription = showingTranslation ? translatedDescription : description
      const dirty = signature(draft) !== serverSig
      const enabledNow = previewCount(draft, skill, workspaces)
      const workspaceIds = new Set(workspaces.map((workspace) => workspace.id))
      const staleCount = Array.isArray(draft.workspaces) ? draft.workspaces.filter((id) => !workspaceIds.has(id)).length : 0
      const targets = skill.userLevel
        ? []
        : workspaces.filter((workspace) => workspace.id !== skill.workspaceId && workspace.workspaceExists !== false)
      const filterText = wsQuery.trim().toLowerCase()
      const visibleWorkspaces = workspaces.filter((workspace) => {
        if (!filterText) return true
        const haystack = [workspace.title || workspace.id, workspace.path || '', workspace.id].join(' ').toLowerCase()
        return haystack.includes(filterText)
      })

      function toggleWorkspace(id) {
        if (!canAssign || draft.global) return
        const workspace = workspaces.find((item) => item.id === id)
        if (!workspace || workspace.workspaceExists === false) return
        setDraft((previous) => {
          let selected = previous.workspaces === null
            ? skill.userLevel ? workspaces.map((item) => item.id) : [skill.workspaceId]
            : [...previous.workspaces]
          if (selected.includes(id)) selected = selected.filter((item) => item !== id)
          else selected.push(id)
          return { ...previous, workspaces: selected }
        })
      }

      async function save() {
        if (!dirty || saving || !settingsAvailable) return
        const normalizedDraft = {
          ...draft,
          note: draft.note.replace(/\r\n?/g, '\n').trim(),
          workspaces: normalizeWorkspaces(draft.workspaces),
        }
        const patch = {}
        if (normalizedDraft.note !== skill.note) patch.note = normalizedDraft.note
        if (normalizedDraft.global !== skill.global) patch.global = normalizedDraft.global
        if (!workspacesEqual(normalizedDraft.workspaces, skill.workspaces)) patch.workspaces = normalizedDraft.workspaces
        if (Object.keys(patch).length === 0) {
          setDraft(normalizedDraft)
          return
        }
        setSaving(true)
        try {
          const result = await requestJson(`${ROUTE}/update`, {
            method: 'POST',
            body: JSON.stringify({ workspaceId: skill.workspaceId, entry: skill.entry, ...patch }),
          })
          setDraft(normalizedDraft)
          onSaved(result.state, t.savedToast(name))
        } catch (error) {
          onError(error, t, lang)
        } finally {
          setSaving(false)
        }
      }

      function discard() {
        if (saving) return
        setDraft(draftOf(skill))
      }

      let badge
      if (!valid) badge = h('span', { className: 'dsh-wsk-badge dsh-wsk-badge-warn' }, t.badgeInvalidOff)
      else if (draft.global) badge = h('span', { className: 'dsh-wsk-badge dsh-wsk-badge-global' }, h(GlobeIcon, { size: 12 }), t.badgeGlobal)
      else if (enabledNow > 0) badge = h('span', { className: 'dsh-wsk-badge dsh-wsk-badge-enabled' }, t.badgeEnabled(enabledNow))
      else badge = h('span', { className: 'dsh-wsk-badge dsh-wsk-badge-off' }, t.badgeOff)

      let mode
      if (draft.global) mode = h('div', { className: 'dsh-wsk-mode is-global' }, h(GlobeIcon, { size: 14 }), h('span', null, t.modeGlobal))
      else if (Array.isArray(draft.workspaces)) {
        mode = h(
          'div',
          { className: 'dsh-wsk-mode' },
          h(InfoIcon, { size: 14 }),
          h('span', null, draft.workspaces.length === 0 ? t.modeNone : t.modeCustom),
        )
      } else if (skill.userLevel) mode = h('div', { className: 'dsh-wsk-mode' }, h(InfoIcon, { size: 14 }), h('span', null, t.modeUserDefault))
      else mode = h('div', { className: 'dsh-wsk-mode' }, h(InfoIcon, { size: 14 }), h('span', null, t.modeLocal(skill.workspaceTitle || skill.workspaceId)))

      const translationControl = (extraClass = '') => translatedDescription
        ? h(
            'button',
            {
              type: 'button',
              className: `dsh-wsk-desc-action${extraClass}`,
              title: showOriginal ? t.showTranslation : t.showOriginal,
              onClick: () => setShowOriginal((previous) => !previous),
            },
            h(TranslateIcon, { size: 12 }),
            showOriginal ? t.showTranslation : t.showOriginal,
          )
        : skill.translationNeeded
          ? h(
              'button',
              {
                type: 'button',
                className: `dsh-wsk-desc-action${extraClass}`,
                onClick: onTranslate,
                disabled: translating || translatingAll,
                'aria-busy': translating ? 'true' : undefined,
              },
              translating ? h('span', { className: 'dsh-wsk-spinner', 'aria-hidden': true }) : h(TranslateIcon, { size: 12 }),
              translating ? t.translating : t.translate,
            )
          : null
      const summaryAction = !expanded && (translatedDescription || skill.translationNeeded)
        ? h('div', { className: 'dsh-wsk-card-actions' }, translationControl(' dsh-wsk-summary-action'))
        : null

      return h(
        'article',
        { className: `dsh-wsk-card${expanded ? ' is-expanded' : ''}${summaryAction ? ' has-summary-action' : ''}` },
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-wsk-summary',
            'aria-expanded': expanded ? 'true' : 'false',
            onClick: () => setExpanded((previous) => !previous),
          },
          h(
            'span',
            { className: 'dsh-wsk-summary-main' },
            h('span', { className: 'dsh-wsk-summary-name', title: name }, name),
            h(
              'span',
              { className: `dsh-wsk-summary-note${notePreview ? '' : ' is-empty'}`, title: notePreview || undefined },
              notePreview || t.noNote,
            ),
            expanded ? null : h(
              'span',
              { className: `dsh-wsk-summary-desc${shownDescription ? '' : ' is-empty'}`, title: shownDescription || undefined },
              showingTranslation ? h('span', { className: 'dsh-wsk-translation-mark' }, t.translationMark) : null,
              shownDescription || t.descEmpty,
            ),
          ),
          h('span', { className: 'dsh-wsk-summary-chevron' }, h(ChevronDownIcon, { size: 16 })),
        ),
        summaryAction,
        expanded ? h(
          'div',
          { className: 'dsh-wsk-details' },
          h(
            'div',
            { className: 'dsh-wsk-card-head' },
            h('div', { className: `dsh-wsk-skill-glyph${valid ? '' : ' is-invalid'}` }, h(SkillGlyph, { size: 19 })),
            h(
              'div',
              { className: 'dsh-wsk-card-main' },
              h(
                'div',
                { className: 'dsh-wsk-name-row' },
                badge,
                skill.kind === 'file' ? h('span', { className: 'dsh-wsk-badge dsh-wsk-badge-file' }, t.badgeFile) : null,
              ),
              h(
                'p',
                { className: `dsh-wsk-desc${shownDescription ? '' : ' is-empty'}`, title: shownDescription || undefined },
                showingTranslation ? h('span', { className: 'dsh-wsk-translation-mark' }, t.translationMark) : null,
                shownDescription || t.descEmpty,
              ),
              translatedDescription || skill.translationNeeded
                ? h('div', { className: 'dsh-wsk-desc-tools' }, translationControl())
                : null,
              h(
                'div',
                { className: 'dsh-wsk-meta' },
                h('span', { className: 'dsh-wsk-meta-item' }, h(FolderIcon, { size: 13 }), h('span', { className: 'dsh-wsk-workspace-chip', title: skill.workspacePath }, skill.workspaceTitle || skill.workspaceId)),
                h('span', { className: 'dsh-wsk-meta-item' }, h('span', { className: 'dsh-wsk-workspace-chip' }, `${skill.rootLabel || '.dsh/skills'}/${skill.entry}`)),
                h('span', { className: 'dsh-wsk-meta-item' }, `${formatBytes(skill.sizeBytes)} · ${t.metaFiles(skill.fileCount)}`),
                h('span', { className: 'dsh-wsk-meta-item' }, t.metaUpdated(formatDate(skill.updatedAt, lang))),
              ),
            ),
            skill.userLevel ? null : h(
              'div',
              { className: 'dsh-wsk-card-tools' },
              h(
                'select',
                {
                  className: 'dsh-wsk-select',
                  value: moveTarget,
                  onChange: (event) => setMoveTarget(event.target.value),
                  disabled: saving || moveBusy || targets.length === 0,
                  'aria-label': t.moveSelectAria(name),
                },
                h('option', { value: '' }, targets.length === 0 ? t.metaWorkspaceMissing : t.movePlaceholder),
                targets.map((workspace) => h('option', { key: workspace.id, value: workspace.id }, workspace.title || workspace.id)),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-wsk-btn dsh-wsk-btn-secondary',
                  disabled: !moveTarget || saving || moveBusy,
                  onClick: () => {
                    const target = targets.find((workspace) => workspace.id === moveTarget)
                    if (target) onMoveRequest({ skill, target })
                  },
                },
                h(ArrowRightIcon, { size: 14 }),
                t.moveButton,
              ),
            ),
          ),
          !valid
          ? h(
              'div',
              { className: 'dsh-wsk-invalid', role: 'status' },
              h(AlertIcon, { size: 15 }),
              h(
                'div',
                null,
                h('strong', null, t.invalidTitle),
                h('ul', null, (skill.issues || []).map((issue, index) => h('li', { key: index }, issue))),
              ),
            )
          : null,
        h(
          'div',
          { className: 'dsh-wsk-body' },
          h(
            'section',
            { className: 'dsh-wsk-pane', 'aria-label': t.notesLabel },
            h(
              'div',
              { className: 'dsh-wsk-pane-head' },
              h('span', { className: 'dsh-wsk-pane-title' }, h(NoteIcon, { size: 14 }), t.notesLabel),
              h('span', { className: 'dsh-wsk-char-count' }, `${draft.note.length} / ${NOTE_LIMIT}`),
            ),
            h('textarea', {
              className: 'dsh-wsk-textarea',
              value: draft.note,
              maxLength: NOTE_LIMIT,
              rows: 3,
              placeholder: t.notesPlaceholder,
              disabled: !editable,
              onChange: (event) => setDraft((previous) => ({ ...previous, note: event.target.value })),
              'aria-label': `${t.notesLabel} · ${name}`,
            }),
            h('p', { className: 'dsh-wsk-note-hint' }, t.notesHint),
          ),
          h(
            'section',
            { className: 'dsh-wsk-pane', 'aria-label': t.scopeLabel },
            h(
              'div',
              { className: 'dsh-wsk-pane-head' },
              h('span', { className: 'dsh-wsk-pane-title' }, h(GlobeIcon, { size: 14 }), t.scopeLabel),
            ),
            valid
              ? h(
                  'div',
                  null,
                  h(
                    'div',
                    { className: 'dsh-wsk-switch-row' },
                    h(
                      'div',
                      { className: 'dsh-wsk-switch-text' },
                      h('div', { className: 'dsh-wsk-switch-title' }, h(GlobeIcon, { size: 14 }), t.globalTitle),
                      h('p', { className: 'dsh-wsk-switch-hint' }, t.globalHint),
                    ),
                    h('button', {
                      type: 'button',
                      role: 'switch',
                      className: 'dsh-wsk-switch',
                      'aria-checked': draft.global ? 'true' : 'false',
                      'aria-label': t.globalTitle,
                      disabled: !canAssign,
                      onClick: () => setDraft((previous) => ({ ...previous, global: !previous.global })),
                    }),
                  ),
                  mode,
                  h(
                    'div',
                    { className: 'dsh-wsk-scope-toolbar' },
                    h('input', {
                      type: 'search',
                      className: 'dsh-wsk-input',
                      value: wsQuery,
                      placeholder: t.convFilterPlaceholder,
                      disabled: !canAssign || draft.global,
                      'aria-label': t.convFilterPlaceholder,
                      onChange: (event) => setWsQuery(event.target.value),
                    }),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-wsk-reset',
                        disabled: !canAssign || (!draft.global && draft.workspaces === null),
                        onClick: () => setDraft((previous) => ({ ...previous, global: false, workspaces: null })),
                      },
                      skill.userLevel ? t.resetUserDefault : t.resetDefault,
                    ),
                  ),
                  h(
                    'div',
                    { className: 'dsh-wsk-conv-list', role: 'group', 'aria-label': t.convTitle },
                    visibleWorkspaces.length === 0
                      ? h('div', { className: 'dsh-wsk-conv-empty' }, workspaces.length === 0 ? t.convEmpty : t.convNoMatch)
                      : visibleWorkspaces.map((workspace) => {
                          const checked = checkedForDraft(draft, skill, workspace)
                          const missing = workspace.workspaceExists === false
                          const disabled = !canAssign || draft.global || missing
                          return h(
                            'label',
                            { key: workspace.id, className: `dsh-wsk-conv${disabled ? ' is-disabled' : ''}` },
                            h('input', {
                              type: 'checkbox',
                              className: 'dsh-wsk-conv-check',
                              checked,
                              disabled,
                              onChange: () => toggleWorkspace(workspace.id),
                            }),
                            h(
                              'span',
                              { className: 'dsh-wsk-conv-text' },
                              h('span', { className: 'dsh-wsk-conv-title' }, workspace.title || workspace.id),
                              h(
                                'span',
                                { className: 'dsh-wsk-conv-sub' },
                                h('span', null, workspace.path || workspace.id),
                                missing ? h('span', null, t.metaWorkspaceMissing) : null,
                              ),
                            ),
                          )
                        }),
                  ),
                  staleCount > 0 ? h('p', { className: 'dsh-wsk-stale' }, t.staleSelected(staleCount)) : null,
                )
              : h('div', { className: 'dsh-wsk-mode' }, h(InfoIcon, { size: 14 }), h('span', null, t.invalidScopeHint)),
          ),
        ),
        h(
          'div',
          { className: 'dsh-wsk-card-foot' },
          h(
            'span',
            { className: `dsh-wsk-dirty${dirty ? ' is-dirty' : ''}` },
            h('span', { className: 'dsh-wsk-dirty-dot', 'aria-hidden': true }),
            dirty ? t.dirty : settingsAvailable ? t.synced : t.saveUnavailable,
          ),
          h(
            'div',
            { className: 'dsh-wsk-foot-actions' },
            h('button', { type: 'button', className: 'dsh-wsk-btn dsh-wsk-btn-ghost', onClick: discard, disabled: !dirty || saving }, t.revert),
            h(
              'button',
              { type: 'button', className: 'dsh-wsk-btn dsh-wsk-btn-primary', onClick: save, disabled: !dirty || saving || !settingsAvailable },
              saving ? h('span', { className: 'dsh-wsk-spinner', 'aria-hidden': true }) : h(CheckIcon, { size: 14 }),
              h('span', null, saving ? t.saving : t.save),
            ),
          ),
        ),
        ) : null,
      )
    }

    function WorkspaceSkillsPage() {
      const lang = currentLang()
      const t = copyForDocument()
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [refreshing, setRefreshing] = useState(false)
      const [loadError, setLoadError] = useState(null)
      const [banner, setBanner] = useState(null)
      const [query, setQuery] = useState('')
      const [filter, setFilter] = useState('all')
      const [moveRequest, setMoveRequest] = useState(null)
      const [moveBusy, setMoveBusy] = useState(false)
      const [moveError, setMoveError] = useState(null)
      const [translatingIds, setTranslatingIds] = useState([])
      const [translatingAll, setTranslatingAll] = useState(false)
      const [translationProgress, setTranslationProgress] = useState({ done: 0, total: 0 })
      const activeTranslations = useRef(new Set())

      useEffect(() => {
        let cancelled = false
        requestJson(`${ROUTE}/state`)
          .then((next) => {
            if (!cancelled) {
              setData(next)
              setLoadError(null)
            }
          })
          .catch((error) => {
            if (!cancelled) setLoadError(describeError(error, t, lang))
          })
          .finally(() => {
            if (!cancelled) setLoading(false)
          })
        return () => {
          cancelled = true
        }
      }, [])

      useEffect(() => {
        if (!banner || banner.type !== 'success') return undefined
        const timer = setTimeout(() => setBanner(null), 4500)
        return () => clearTimeout(timer)
      }, [banner])

      async function refresh() {
        if (refreshing) return
        setRefreshing(true)
        try {
          const next = await requestJson(`${ROUTE}/state`)
          setData(next)
          setLoadError(null)
        } catch (error) {
          setBanner({ type: 'error', text: describeError(error, t, lang) })
        } finally {
          setRefreshing(false)
        }
      }

      function handleSaved(state, message) {
        setData(state)
        setBanner({ type: 'success', text: message })
      }

      function handleError(error, copy, language) {
        setBanner({ type: 'error', text: describeError(error, copy, language) })
      }

      async function translateOne(skill, notifySuccess) {
        if (!skill || activeTranslations.current.has(skill.id)) return false
        activeTranslations.current.add(skill.id)
        setTranslatingIds(Array.from(activeTranslations.current))
        try {
          const result = await requestJson(`${ROUTE}/translate`, {
            method: 'POST',
            body: JSON.stringify({ id: skill.id }),
          })
          if (!result || !result.translation || typeof result.translation.text !== 'string' || !result.translation.text.trim()) {
            const invalid = new Error('Invalid translation response')
            invalid.code = 'TRANSLATION_INVALID_RESPONSE'
            throw invalid
          }
          setData((previous) => {
            if (!previous || !Array.isArray(previous.skills)) return previous
            return {
              ...previous,
              skills: previous.skills.map((item) => item.id === skill.id ? { ...item, descriptionTranslation: result.translation } : item),
            }
          })
          if (result.cacheSaved === false) setBanner({ type: 'warning', text: t.translationCacheWarning })
          else if (notifySuccess) setBanner({ type: 'success', text: t.translatedToast(skill.name || skill.entry) })
          return true
        } catch (error) {
          setBanner({ type: 'error', text: describeError(error, t, lang) })
          return false
        } finally {
          activeTranslations.current.delete(skill.id)
          setTranslatingIds(Array.from(activeTranslations.current))
        }
      }

      async function translateAll() {
        if (translatingAll || activeTranslations.current.size > 0) return
        const queue = skills.filter(needsTranslation)
        if (queue.length === 0) return
        setTranslatingAll(true)
        setTranslationProgress({ done: 0, total: queue.length })
        let completed = 0
        for (const skill of queue) {
          const ok = await translateOne(skill, false)
          if (!ok) break
          completed += 1
          setTranslationProgress({ done: completed, total: queue.length })
        }
        setTranslatingAll(false)
      }

      async function performMove() {
        if (!moveRequest || moveBusy) return
        setMoveBusy(true)
        setMoveError(null)
        const { skill, target } = moveRequest
        try {
          const result = await requestJson(`${ROUTE}/move`, {
            method: 'POST',
            body: JSON.stringify({ fromWorkspaceId: skill.workspaceId, toWorkspaceId: target.id, entry: skill.entry }),
          })
          setData(result.state)
          setMoveRequest(null)
          if (result.settingsWarning) setBanner({ type: 'warning', text: lang === 'zh' ? result.settingsWarning : t.movedSettingsWarning })
          else setBanner({ type: 'success', text: t.movedToast(skill.name || skill.entry, target.title || target.id) })
        } catch (error) {
          setMoveError(describeError(error, t, lang))
        } finally {
          setMoveBusy(false)
        }
      }

      function cancelMove() {
        if (moveBusy) return
        setMoveRequest(null)
        setMoveError(null)
      }

      const skills = data && Array.isArray(data.skills) ? data.skills : []
      const workspaces = data && Array.isArray(data.workspaces) ? data.workspaces : []
      const search = query.trim().toLowerCase()
      const filtered = skills.filter((skill) => {
        if (search) {
          const haystack = [
            skill.name,
            skill.entry,
            skill.description,
            hasTranslation(skill) ? skill.descriptionTranslation.text : '',
            skill.workspaceTitle,
            skill.rootLabel,
            skill.userLevel ? '用户级技能 user skill' : '',
            skill.note,
          ].join(' ').toLowerCase()
          if (!haystack.includes(search)) return false
        }
        if (filter === 'enabled') return skill.enabledCount > 0
        if (filter === 'global') return skill.global === true
        if (filter === 'off') return skill.enabledCount === 0
        return true
      })
      const counts = {
        all: skills.length,
        enabled: skills.filter((skill) => skill.enabledCount > 0).length,
        global: skills.filter((skill) => skill.global === true).length,
        off: skills.filter((skill) => skill.enabledCount === 0).length,
      }
      const settingsAvailable = data ? data.settingsAvailable !== false : true
      const translationCandidates = skills.filter(needsTranslation)
      const filters = [
        ['all', t.filterAll],
        ['enabled', t.filterEnabled],
        ['global', t.filterGlobal],
        ['off', t.filterOff],
      ]

      let body
      if (loading && !data) {
        body = h('div', { className: 'dsh-wsk-state-card' }, h('span', { className: 'dsh-wsk-spinner', 'aria-hidden': true }), h('p', { className: 'dsh-wsk-state-body' }, t.loading))
      } else if (loadError && !data) {
        body = h(
          'div',
          { className: 'dsh-wsk-state-card', role: 'alert' },
          h('div', { className: 'dsh-wsk-state-icon is-error' }, h(AlertIcon, { size: 22 })),
          h('h2', { className: 'dsh-wsk-state-title' }, t.loadErrorTitle),
          h('p', { className: 'dsh-wsk-state-body' }, loadError),
          h('button', { type: 'button', className: 'dsh-wsk-btn dsh-wsk-btn-secondary', onClick: refresh }, h(RefreshIcon, { size: 14 }), t.retry),
        )
      } else if (skills.length === 0) {
        body = h(
          'div',
          { className: 'dsh-wsk-state-card' },
          h('div', { className: 'dsh-wsk-state-icon' }, h(SkillsIcon, { size: 22 })),
          h('h2', { className: 'dsh-wsk-state-title' }, t.noSkillsTitle),
          h('p', { className: 'dsh-wsk-state-body' }, t.noSkillsHint),
        )
      } else if (filtered.length === 0) {
        body = h(
          'div',
          { className: 'dsh-wsk-state-card' },
          h('div', { className: 'dsh-wsk-state-icon' }, h(SearchIcon, { size: 21 })),
          h('h2', { className: 'dsh-wsk-state-title' }, t.noMatchTitle),
          h('p', { className: 'dsh-wsk-state-body' }, t.noMatchHint),
          h('button', { type: 'button', className: 'dsh-wsk-btn dsh-wsk-btn-secondary', onClick: () => { setQuery(''); setFilter('all') } }, t.clearFilters),
        )
      } else {
        body = h(
          'div',
          { className: 'dsh-wsk-list' },
          filtered.map((skill) =>
            h(SkillCard, {
              key: skill.id,
              skill,
              workspaces,
              settingsAvailable,
              t,
              lang,
              moveBusy,
              onMoveRequest: (request) => {
                setMoveError(null)
                setMoveRequest(request)
              },
              onSaved: handleSaved,
              onError: handleError,
              onTranslate: () => translateOne(skill, true),
              translating: translatingIds.includes(skill.id),
              translatingAll,
            }),
          ),
        )
      }

      return h(
        'div',
        { className: 'dsh-wsk-page' },
        h(
          'div',
          { className: 'dsh-wsk-scroll' },
          h(
            'div',
            { className: 'dsh-wsk-content' },
            h(
              'header',
              { className: 'dsh-wsk-heading' },
              h(
                'div',
                { className: 'dsh-wsk-heading-main' },
                h('div', { className: 'dsh-wsk-logo' }, h(SkillsIcon, { size: 22 })),
                h(
                  'div',
                  { className: 'dsh-wsk-heading-text' },
                  h('h1', { className: 'dsh-wsk-title' }, t.title),
                  h('p', { className: 'dsh-wsk-subtitle' }, t.subtitle),
                ),
              ),
              h(
                'div',
                { className: 'dsh-wsk-heading-actions' },
                data
                  ? h('span', { className: 'dsh-wsk-totals' }, h('strong', null, t.totalsSkills(skills.length)), h('span', { className: 'dsh-wsk-total-sep' }), t.totalsEnabled(counts.enabled), h('span', { className: 'dsh-wsk-total-sep' }), t.totalsWorkspaces(workspaces.length))
                  : null,
                data
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-wsk-btn dsh-wsk-btn-secondary',
                        onClick: translateAll,
                        disabled: translatingAll || translationCandidates.length === 0 || translatingIds.length > 0,
                        title: translationCandidates.length === 0 ? t.allTranslatedHint : t.translateAllHint,
                        'aria-busy': translatingAll ? 'true' : undefined,
                      },
                      translatingAll ? h('span', { className: 'dsh-wsk-spinner', 'aria-hidden': true }) : h(TranslateIcon, { size: 15 }),
                      h('span', null, translatingAll
                        ? t.translationProgress(translationProgress.done, translationProgress.total)
                        : translationCandidates.length > 0 ? `${t.translateAll} (${translationCandidates.length})` : t.translateAll),
                    )
                  : null,
                h(
                  'button',
                  { type: 'button', className: 'dsh-wsk-btn dsh-wsk-btn-secondary', onClick: refresh, disabled: refreshing },
                  refreshing ? h('span', { className: 'dsh-wsk-spinner', 'aria-hidden': true }) : h(RefreshIcon, { size: 15 }),
                  h('span', null, refreshing ? t.refreshing : t.refresh),
                ),
              ),
            ),
            h(
              'div',
              { className: 'dsh-wsk-toolbar' },
              h(
                'div',
                { className: 'dsh-wsk-search' },
                h(SearchIcon, { size: 15 }),
                h('input', {
                  type: 'search',
                  className: 'dsh-wsk-input',
                  value: query,
                  placeholder: t.searchPlaceholder,
                  'aria-label': t.searchPlaceholder,
                  onChange: (event) => setQuery(event.target.value),
                }),
                query
                  ? h('button', { type: 'button', className: 'dsh-wsk-search-clear', onClick: () => setQuery(''), 'aria-label': t.clearFilters }, h(CloseIcon, { size: 13 }))
                  : null,
              ),
              h(
                'div',
                { className: 'dsh-wsk-filters', role: 'group', 'aria-label': t.filterAll },
                filters.map(([value, label]) =>
                  h(
                    'button',
                    {
                      key: value,
                      type: 'button',
                      className: `dsh-wsk-filter${filter === value ? ' is-active' : ''}`,
                      'aria-pressed': filter === value ? 'true' : 'false',
                      onClick: () => setFilter(value),
                    },
                    label,
                    h('span', { className: 'dsh-wsk-filter-count' }, String(counts[value])),
                  ),
                ),
              ),
              data ? h('span', { className: 'dsh-wsk-filter-meta' }, t.filterMeta(filtered.length, skills.length)) : null,
            ),
            h(
              'div',
              { className: 'dsh-wsk-banners' },
              banner ? h(Banner, { banner, onClose: () => setBanner(null), t }) : null,
              data && !settingsAvailable ? h(Banner, { banner: { type: 'warning', text: t.settingsUnavailable }, t }) : null,
            ),
            body,
            h('p', { className: 'dsh-wsk-footnote' }, t.footnote),
          ),
        ),
        h(MoveDialog, { request: moveRequest, busy: moveBusy, error: moveError, onCancel: cancelMove, onConfirm: performMove, t, lang }),
      )
    }

    let inlineStyle
    return {
      inject: ['slots'],
      apply(ctx) {
        let inserted = false
        try {
          const styles = typeof ctx.get === 'function' ? ctx.get('styles') : undefined
          if (styles && typeof styles.insert === 'function') {
            styles.insert(CSS)
            inserted = true
          }
        } catch (error) {
          console.warn('[dsh-workspace-skills] styles.insert unavailable; falling back to an inline style element', error)
        }
        if (!inserted && typeof document !== 'undefined' && document.head) {
          inlineStyle = document.getElementById(STYLE_ID) || document.createElement('style')
          inlineStyle.id = STYLE_ID
          inlineStyle.textContent = CSS
          if (!inlineStyle.parentNode) document.head.appendChild(inlineStyle)
        }
        ctx.slots.inject('main', () =>
          ctx.slots.register(
            {
              name: 'main',
              key: PANEL_ID,
            },
            WorkspaceSkillsPage,
          ),
        )
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 20,
              label: () => copyForDocument().panel,
            },
            SkillsIcon,
          ),
        )
      },
    }
  },
})
