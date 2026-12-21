/** Radix Dialog with the app's look: a centred modal, or a right-hand sheet (the request drawer). */
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

type ContentProps = ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  title: ReactNode;
  /** Shown under the title; also the accessible description. */
  description?: ReactNode;
  /** sheet = full-height panel on the right (request drawer). */
  variant?: 'modal' | 'sheet';
  /** Hide the title visually (still announced) when the body renders its own heading. */
  hideTitle?: boolean;
};

export function DialogContent({
  title,
  description,
  variant = 'modal',
  hideTitle = false,
  className,
  children,
  ...props
}: ContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/40" />
      <DialogPrimitive.Content
        {...(description ? {} : { 'aria-describedby': undefined })}
        className={cn(
          'fixed z-50 flex flex-col border border-line-strong bg-surface text-ink focus:outline-none',
          variant === 'modal' &&
            'top-1/2 left-1/2 max-h-[90vh] w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-lg',
          variant === 'sheet' && 'inset-y-0 right-0 w-[min(46rem,100vw)] border-y-0 border-r-0',
          className,
        )}
        {...props}
      >
        <div
          className={cn(
            'flex items-start justify-between gap-4 px-5 pt-4',
            hideTitle && 'sr-only',
            !description && 'pb-1',
          )}
        >
          <DialogPrimitive.Title className="text-base font-semibold">{title}</DialogPrimitive.Title>
        </div>
        {description && (
          <DialogPrimitive.Description className={cn('px-5 pb-1 text-sm text-muted', hideTitle && 'sr-only')}>
            {description}
          </DialogPrimitive.Description>
        )}
        <DialogPrimitive.Close
          className="absolute top-3 right-3 rounded p-1.5 text-muted hover:bg-line/60 hover:text-ink"
          aria-label="Close"
        >
          <X className="size-4" />
        </DialogPrimitive.Close>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/** Scrollable body + footer row for modal forms. */
export function DialogBody({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 py-3', className)} {...props} />;
}

export function DialogFooter({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      className={cn('flex items-center justify-end gap-2 border-t border-line px-5 py-3', className)}
      {...props}
    />
  );
}
