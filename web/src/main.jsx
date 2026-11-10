import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import './ui2-session.css';
import './ui2-diff.css';
import './ui2-hub.css';
import './ui2-forms.css';
import './ui2-shell.css';

createRoot(document.getElementById('root')).render(<App />);
