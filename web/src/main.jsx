import React from 'react';
import { createRoot } from 'react-dom/client';
// CSS 순서가 곧 적용 순서: 층 순서 선언 → Astryx 초기화·부품·테마 → 허브 기존 CSS(legacy 층)
import './astryx-setup.css';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/fonts.css';
import '@astryxdesign/theme-neutral/theme.css';
import './legacy.css';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import App from './App.jsx';

// 허브 화면은 어두운 화면만 있어 다크 고정. Theme 이 <html> 에 data-theme·data-astryx-theme 를 씀
// (허브 자체 테마 선택은 data-hub-theme, App.jsx)
createRoot(document.getElementById('root')).render(
  <Theme theme={neutralTheme} mode="dark">
    <App />
  </Theme>
);
