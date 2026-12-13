// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { glass } from "open-bot-avatar/materials/glass";
import { metal } from "./shape-metal";

vi.mock("open-bot-avatar/materials/glass", () => ({ glass: { render: vi.fn() } }));

it("places the metal reflection on the thumbnail even after a large avatar", () => {
  const source = document.createElement("canvas");
  source.width = source.height = 256;
  vi.mocked(glass.render).mockReturnValue({ canvas: source, x: 0, y: 192, size: 64, cx: 50, cy: 50, radius: 40 });
  const ctx = {
    drawImage: vi.fn(), clearRect: vi.fn(), save: vi.fn(), restore: vi.fn(), fillRect: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  };
  const get = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
  try {
    const image = metal.render({} as never, {} as never, { color: "green", ink: "black", eyes: [] }, 1);
    expect(image).toMatchObject({ x: 0, y: 0, size: 64, radius: 40 });
    expect(ctx.drawImage).toHaveBeenCalledWith(source, 0, 192, 64, 64, 0, 0, 64, 64);
    expect(ctx.createLinearGradient).toHaveBeenCalledWith(expect.any(Number), 0, expect.any(Number), 64);
  } finally {
    get.mockRestore();
  }
});
