'use client';

import React, { useRef } from 'react';

interface ModalBackdropProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onClick'> {
  onClose?: () => void;
  disabled?: boolean;
  stopPropagation?: boolean;
  children: React.ReactNode;
}

/**
 * Sigurna pozadina (backdrop) za modalne prozore.
 *
 * Zatvara modal ISKLJUČIVO ako je klik i započeo (pointerdown) i završio (click)
 * izravno na samoj tamnoj pozadini izvan okvira modala.
 * Time se sprječava slučajno zatvaranje pri označavanju teksta mišem unutar
 * polja/obrasca kada kursor prijeđe izvan ruba modala prije otpuštanja tipke miša.
 */
export function ModalBackdrop({
  onClose,
  disabled = false,
  stopPropagation = false,
  children,
  onPointerDown,
  onPointerCancel,
  ...rest
}: ModalBackdropProps) {
  const pointerDownOnBackdropRef = useRef(false);

  return (
    <div
      {...rest}
      onPointerDown={(e) => {
        pointerDownOnBackdropRef.current = e.target === e.currentTarget;
        onPointerDown?.(e);
      }}
      onPointerCancel={(e) => {
        pointerDownOnBackdropRef.current = false;
        onPointerCancel?.(e);
      }}
      onClick={(e) => {
        if (stopPropagation) {
          e.stopPropagation();
        }
        const startedOnBackdrop = pointerDownOnBackdropRef.current;
        pointerDownOnBackdropRef.current = false;
        if (!disabled && startedOnBackdrop && e.target === e.currentTarget) {
          onClose?.();
        }
      }}
    >
      {children}
    </div>
  );
}
