import React from 'react';

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('Console React ErrorBoundary caught an error:', error, errorInfo);
  }

  handleReset = () => {
    try {
      localStorage.removeItem('chaptech.token');
      localStorage.removeItem('chaptech.compte');
      sessionStorage.clear();
    } catch {}
    window.location.assign('/login');
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-xl p-6 text-center space-y-4">
            <div className="w-12 h-12 mx-auto rounded-full bg-rose-50 text-rose-600 flex items-center justify-center font-bold text-xl border border-rose-200">
              !
            </div>
            <h2 className="text-lg font-bold text-slate-900">Une erreur d'affichage est survenue</h2>
            <p className="text-xs text-slate-500">
              Une mise à jour ou un problème de cache local empêche l'affichage normal de la console.
            </p>
            {this.state.error?.message && (
              <div className="bg-slate-100 p-2.5 rounded-lg text-[11px] font-mono text-slate-700 text-left overflow-x-auto max-h-32">
                {this.state.error.message}
              </div>
            )}
            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold text-xs transition cursor-pointer"
              >
                Recharger la page
              </button>
              <button
                type="button"
                onClick={this.handleReset}
                className="w-full py-2 px-4 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium text-xs transition cursor-pointer"
              >
                Réinitialiser la session & vider le cache local
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
