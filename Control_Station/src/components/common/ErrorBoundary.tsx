import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("[Station ErrorBoundary Caught]", error, errorInfo);
  }

  private handleReload = () => {
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div
          style={{
            backgroundColor: "#0d1117",
            color: "#e6edf3",
            minHeight: "100vh",
            padding: "40px 20px",
            fontFamily: "Inter, 'Segoe UI', Arial, sans-serif",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              backgroundColor: "#161b22",
              border: "1px solid #da3633",
              borderRadius: "8px",
              padding: "24px 32px",
              maxWidth: "600px",
              width: "100%",
              boxShadow: "0 8px 24px rgba(0,0,0,0.5)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "16px" }}>
              <span
                style={{
                  backgroundColor: "#da3633",
                  color: "#ffffff",
                  fontSize: "11px",
                  fontWeight: 800,
                  padding: "3px 8px",
                  borderRadius: "4px",
                }}
              >
                CRITICAL UI ERROR
              </span>
              <h2 style={{ margin: 0, fontSize: "16px", color: "#f85149" }}>
                Rover Control Station Recovered
              </h2>
            </div>
            <p style={{ color: "#8b949e", fontSize: "13px", lineHeight: "1.5", margin: "0 0 16px 0" }}>
              An unexpected runtime error occurred during rendering. The application caught the exception to prevent a complete crash.
            </p>
            {this.state.error && (
              <pre
                style={{
                  backgroundColor: "#0b0e14",
                  border: "1px solid #30363d",
                  borderRadius: "6px",
                  padding: "12px",
                  fontSize: "12px",
                  color: "#ff7b72",
                  overflowX: "auto",
                  fontFamily: "var(--font-mono, monospace)",
                  marginBottom: "20px",
                }}
              >
                {this.state.error.message || String(this.state.error)}
              </pre>
            )}
            <button
              onClick={this.handleReload}
              style={{
                backgroundColor: "#238636",
                border: "1px solid #2ea043",
                color: "#ffffff",
                padding: "8px 16px",
                borderRadius: "6px",
                fontSize: "13px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Reload Control Station
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
