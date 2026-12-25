// useConvert.ts — "a song becomes code" for a React page. Everything that is
// more than wiring lives in lib/conversion.ts: a page without React uses the
// same object, and Node can test it.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Conversion } from '../lib/conversion';

export type { ConvertRequest } from '../lib/conversion';

export function useConvert() {
  const [conversion] = useState(() => new Conversion());
  const state = useSyncExternalStore(conversion.subscribe, conversion.getState);
  useEffect(() => {
    conversion.open();
    return conversion.close;
  }, [conversion]);
  return {
    ...state,
    convert: conversion.convert,
    pickFile: conversion.pick,
    replaceFile: conversion.replace,
    regenerate: conversion.regenerate,
    cancel: conversion.cancel,
  };
}
