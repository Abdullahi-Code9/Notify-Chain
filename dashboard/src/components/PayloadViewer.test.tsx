import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { PayloadViewer } from './PayloadViewer';

expect.extend(toHaveNoViolations);

Object.assign(navigator, {
  clipboard: { writeText: jest.fn().mockResolvedValue(undefined) },
});

describe('PayloadViewer (#1282)', () => {
  describe('valid JSON rendering', () => {
    const payload = JSON.stringify({ event: 'TaskCreated', ledger: 100, active: true }, null, 2);

    it('renders a syntax-highlighted formatted tree by default', () => {
      const { container } = render(<PayloadViewer value={payload} />);
      expect(container.querySelector('.payload-viewer__tree')).toBeTruthy();
      expect(container.querySelector('.payload-viewer__token--key')).toBeTruthy();
      expect(container.querySelector('.payload-viewer__token--number')).toBeTruthy();
      expect(container.querySelector('.payload-viewer__token--boolean')).toBeTruthy();
    });

    it('switches to the raw view and shows the full JSON text', () => {
      render(<PayloadViewer value={payload} />);

      fireEvent.click(screen.getByRole('button', { name: /raw view/i }));
      expect(document.querySelector('.payload-viewer__raw')).toBeTruthy();
    });

    it('nested objects are collapsed by default and expand on click', () => {
      const nested = JSON.stringify({ outer: { inner: 'hello' } }, null, 2);
      render(<PayloadViewer value={nested} label="payload" />);

      // Root node is expanded; inner is not.
      expect(screen.queryByText(/"hello"/)).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /outer/i }));
      expect(screen.getByText('"hello"')).toBeInTheDocument();
    });

    it('copies the original payload text when copy is clicked', async () => {
      render(<PayloadViewer value={payload} />);
      fireEvent.click(screen.getByRole('button', { name: /copy original payload/i }));
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(payload);
      expect(await screen.findByText('Original payload copied')).toBeInTheDocument();
    });
  });

  describe('invalid / non-JSON rendering (#1282 fallback)', () => {
    it('shows the readable fallback for non-JSON strings', () => {
      const { container } = render(<PayloadViewer value="plain text payload" />);
      expect(container.querySelector('.payload-viewer__fallback')).toBeTruthy();
      expect(container.querySelector('.payload-viewer__fallback-note')).toBeTruthy();
      expect(screen.getByText('plain text payload')).toBeInTheDocument();
    });

    it('renders a numeric primitive without crashing', () => {
      render(<PayloadViewer value={42} />);
      expect(screen.getByText('42')).toBeInTheDocument();
    });

    it('renders a null payload without crashing', () => {
      render(<PayloadViewer value={null} />);
      expect(document.querySelector('.payload-viewer')).toBeTruthy();
    });

    it('renders an object payload directly without crashing', () => {
      render(<PayloadViewer value={{ status: 'ok' }} />);
      expect(document.querySelector('.payload-viewer__tree')).toBeTruthy();
    });
  });

  describe('accessibility (#1282)', () => {
    it('has no accessibility violations on a valid JSON payload', async () => {
      const { container } = render(
        <PayloadViewer value={JSON.stringify({ a: 1 })} label="event payload" />,
      );
      expect(await axe(container)).toHaveNoViolations();
    });

    it('has no accessibility violations on a non-JSON payload', async () => {
      const { container } = render(<PayloadViewer value="raw string" />);
      expect(await axe(container)).toHaveNoViolations();
    });
  });
});
