import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles.css';

// Scaffold entry — the full application (router, library, reader) lands in
// the core-reader tier. See TODO.md.
function App(): React.ReactElement {
  return (
    <div className="flex min-h-screen items-center justify-center bg-stone-100 text-stone-800">
      <div className="text-center">
        <h1 className="text-2xl font-semibold">Dogear</h1>
        <p className="mt-2 text-sm text-stone-500">Web app scaffold — UI arrives with the core reader tier.</p>
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
