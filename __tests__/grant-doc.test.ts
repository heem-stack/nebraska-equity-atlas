import { buildGrantDoc } from '@/lib/grant-doc';

describe('buildGrantDoc', () => {
  it('returns a Blob', async () => {
    const blob = await buildGrantDoc({
      title: 'Test Grant',
      organization: 'Test Org',
      amount: 50000,
      narrative: 'This is a test narrative.',
    });
    expect(blob).toBeInstanceOf(Blob);
  });

  it('returns a non-empty Blob', async () => {
    const blob = await buildGrantDoc({
      title: 'Test Grant',
      organization: 'Test Org',
      amount: 50000,
      narrative: 'This is a test narrative.',
    });
    expect(blob.size).toBeGreaterThan(0);
  });

  it('uses correct MIME type for docx', async () => {
    const blob = await buildGrantDoc({
      title: 'Test Grant',
      organization: 'Test Org',
      amount: 50000,
      narrative: 'This is a test narrative.',
    });
    expect(blob.type).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  });
});
