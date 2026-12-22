import { useCallback } from 'react';
import { translate, type Language, type TranslationKey, type TranslationParams } from '../i18n';
import { useAppStore } from '../stores/app-store';

export interface Translator {
  language: Language;
  t: (key: TranslationKey, params?: TranslationParams) => string;
}

export function useT(): Translator {
  const language = useAppStore((state) => state.language);
  const t = useCallback(
    (key: TranslationKey, params?: TranslationParams) => translate(language, key, params),
    [language],
  );
  return { language, t };
}
