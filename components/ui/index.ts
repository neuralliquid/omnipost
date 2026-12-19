// Shared UI Components - Barrel Exports

// New Shared Components (Production-Ready)
export { default as Button } from './Button';
export { default as FormField } from './FormField';
export { Card, CardHeader, CardBody, CardFooter } from './Card';
export { LoadingSpinner } from './LoadingSpinner';
export { EmptyState } from './EmptyState';
export { PageSkeleton } from './PageSkeleton';
export { default as StatusBadge } from './StatusBadge';
export { ToastProvider, useToast } from './Toast';
export { default as CommandPalette } from './CommandPalette';
export { Dialog } from './Dialog';
export type { DialogProps, DialogSize } from './Dialog';
export { ConfirmDialog } from './ConfirmDialog';
export type { ConfirmDialogProps } from './ConfirmDialog';
export { ErrorBanner } from './ErrorBanner';
export type { ErrorBannerProps, ErrorBannerVariant } from './ErrorBanner';
export { ErrorBoundary, withErrorBoundary } from './ErrorBoundary';
export { default as ScrollingHeader } from './ScrollingHeader';
export { default as SharedFooter } from './SharedFooter';

// Existing Components
export { default as AdaptationCard } from './AdaptationCard';
export { default as WorkflowStage } from './WorkflowStage';
export { default as ErrorMessage } from './ErrorMessage';
export { default as LoadingState } from './LoadingState';
export { default as Header } from './Header';
export { default as Footer } from './Footer';
export { default as Hero } from './Hero';
export { default as Layout } from './Layout';
export { default as Authentication } from './Authentication';
export { default as LoginForm } from './LoginForm';
export { default as AuditTrail } from './AuditTrail';
export { default as NotificationSystem } from './NotificationSystem';
export { default as MobileResponsiveness } from './MobileResponsiveness';
