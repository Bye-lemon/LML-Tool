import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, Home, RefreshCw, RotateCw } from "@/components/ui/fluent-icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

interface ErrorBoundaryProps {
  children: ReactNode;
  title?: string;
  /** 路由等外部状态变化时清除错误态，避免一次渲染错误锁死后续页面。 */
  resetKey?: string;
  onReset?: () => void;
  onError?: () => void;
  /** 提供时显示「返回工作台」，由外层负责导航。 */
  onGoHome?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[ErrorBoundary]", error, info.componentStack);
    this.props.onError?.();
  }

  override componentDidUpdate(previous: ErrorBoundaryProps) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  handleReset = () => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  handleGoHome = () => {
    this.setState({ error: null });
    this.props.onGoHome?.();
  };

  handleReload = () => {
    window.location.reload();
  };

  override render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-[240px] items-center justify-center p-6">
          <Alert variant="destructive" className="max-w-lg">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>{this.props.title ?? "页面渲染出错"}</AlertTitle>
            <AlertDescription className="space-y-3">
              <p>其它页面仍可使用；返回工作台或重新加载后可继续。</p>
              <p className="font-mono text-xs break-words">{this.state.error.message}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={this.handleReset}>
                  <RotateCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  重试
                </Button>
                {this.props.onGoHome ? (
                  <Button type="button" variant="outline" size="sm" onClick={this.handleGoHome}>
                    <Home className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                    返回工作台
                  </Button>
                ) : null}
                <Button type="button" variant="outline" size="sm" onClick={this.handleReload}>
                  <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  重新加载
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        </div>
      );
    }

    return this.props.children;
  }
}
