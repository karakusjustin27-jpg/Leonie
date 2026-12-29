import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ChatErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Fehler im Chat-Bereich:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <h2 className="font-display text-[20px] font-semibold text-[#F0ECE6]">
            Da ist etwas beim Anzeigen schiefgelaufen
          </h2>
          <p className="mt-2 max-w-sm text-[14px] text-[#9A9FA9]">
            Deine Nachrichten und Erinnerungen sind lokal sicher gespeichert.
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="mt-5 min-h-[44px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] px-4 inline-flex items-center gap-2 text-[14px] font-medium text-[#FAF6F6] transition-colors cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" />
            Chat neu anzeigen
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
