import { describe, expect, it } from 'vitest';
import {
  DICTIONARY_CUSTOM_TYPE_VALUE,
  validateDictionaryInput,
} from '../lib/dictionaryValidation';
import { mapUploadError, validateUploadFile } from '../lib/documentHelpers';

describe('validateUploadFile', () => {
  const limits = { maxUploadMb: 5, allowedExtensions: ['pdf', 'docx', 'txt'] };

  it('accepts valid file within extension and size limits', () => {
    const res = validateUploadFile({ name: 'handbook.docx', size: 1024 * 500 }, limits);
    expect(res).toEqual({ valid: true, error: null });
  });

  it('rejects disallowed extensions and files above maxUploadMb', () => {
    const badExt = validateUploadFile({ name: 'malware.exe', size: 100 }, limits);
    expect(badExt.valid).toBe(false);
    expect(badExt.error).toMatch(/Unsupported file type/i);

    const tooBig = validateUploadFile({ name: 'big.pdf', size: 6 * 1024 * 1024 }, limits);
    expect(tooBig.valid).toBe(false);
    expect(tooBig.error).toMatch(/5 MB limit/i);

    const empty = validateUploadFile({ name: 'empty.txt', size: 0 }, limits);
    expect(empty.valid).toBe(false);
    expect(empty.error).toMatch(/empty/i);
  });
});

describe('mapUploadError', () => {
  const limits = { maxUploadMb: 15, allowedExtensions: ['pdf', 'docx'] };

  it('maps 409, 413, 415, 422, and 500 to specific actionable guidance', () => {
    expect(mapUploadError({ status: 409, code: 'DUPLICATE_DOCUMENT' }, limits).title).toBe(
      'Duplicate document'
    );
    expect(mapUploadError({ status: 413 }, limits).title).toBe('File too large');
    expect(mapUploadError({ status: 415 }, limits).title).toBe('Unsupported file format');
    expect(mapUploadError({ status: 422 }, limits).title).toBe('File could not be parsed');
    expect(mapUploadError({ status: 500 }, limits).title).toBe('Upload failed');
  });
});

describe('validateDictionaryInput', () => {
  it('enforces term length 2..100 and custom type pattern /^[A-Z][A-Z_]*$/', () => {
    expect(validateDictionaryInput({ term: 'A', selectedType: 'CLIENT' }).valid).toBe(false);
    expect(
      validateDictionaryInput({ term: 'x'.repeat(101), selectedType: 'CLIENT' }).valid
    ).toBe(false);

    const validPreset = validateDictionaryInput({
      term: '  Project Falcon  ',
      selectedType: 'PROJECT_CODE',
    });
    expect(validPreset).toMatchObject({ valid: true, term: 'Project Falcon', type: 'PROJECT_CODE' });

    const invalidCustom = validateDictionaryInput({
      term: 'Nimbus Core',
      selectedType: DICTIONARY_CUSTOM_TYPE_VALUE,
      customType: 'bad-type-1',
    });
    expect(invalidCustom.valid).toBe(false);
    expect(invalidCustom.errors.type).toBeDefined();

    const validCustom = validateDictionaryInput({
      term: 'Nimbus Core',
      selectedType: DICTIONARY_CUSTOM_TYPE_VALUE,
      customType: 'INTERNAL_SYSTEM',
    });
    expect(validCustom).toMatchObject({
      valid: true,
      term: 'Nimbus Core',
      type: 'INTERNAL_SYSTEM',
    });
  });
});
