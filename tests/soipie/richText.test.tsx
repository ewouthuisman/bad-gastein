import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { richText } from '../../src/features/soipie/richText';

const html = (s: string) => render(<p>{richText(s)}</p>).container.innerHTML;

describe('richText', () => {
  it('renders **bold** as bold', () => {
    expect(html('Jij zit op **0%**, slappeling.')).toBe('<p>Jij zit op <strong>0%</strong>, slappeling.</p>');
  });

  it('still bolds when the closing star is short', () => {
    expect(html('**Wengeralm* is de plek')).toBe('<p><strong>Wengeralm</strong> is de plek</p>');
  });

  it('handles several bold parts and italics', () => {
    expect(html('**Ewout** en **Bas** zijn *echt* nuchter')).toBe(
      '<p><strong>Ewout</strong> en <strong>Bas</strong> zijn <em>echt</em> nuchter</p>',
    );
  });

  it('turns star bullets into dots and drops stray stars', () => {
    expect(html('Dicht:\n* Graukogel\n- Gipfelbahn **')).toBe('<p>Dicht:\n• Graukogel\n• Gipfelbahn </p>');
  });

  it('leaves plain text alone', () => {
    expect(html('5 * 3 = 15')).toBe('<p>5 * 3 = 15</p>');
  });
});
