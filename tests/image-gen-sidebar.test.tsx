import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ImageGenSidebar } from "@/components/image-gen/ImageGenSidebar";

afterEach(cleanup);
function Sidebar() {
  const [model, setModel] = useState("gpt-image-2");
  const [quality, setQuality] = useState("auto");
  const [background, setBackground] = useState("auto");
  const [format, setFormat] = useState("jpeg");
  return (
    <ImageGenSidebar
      mode="generate"
      serviceId="service"
      onServiceIdChange={() => {}}
      services={[{ id: "service", label: "服务", model: "gpt-image-2" }]}
      model={model}
      onModelChange={setModel}
      quality={quality}
      onQualityChange={setQuality}
      aspectRatio="auto"
      onAspectRatioChange={() => {}}
      count="1"
      onCountChange={() => {}}
      background={background}
      onBackgroundChange={setBackground}
      outputFormat={format}
      onOutputFormatChange={setFormat}
      imagePaths={[]}
      onImagePathsChange={() => {}}
      maskPath={null}
      onMaskPathChange={() => {}}
    />
  );
}

it("allows model editing and keeps a quality selected when pressed again", async () => {
  render(<Sidebar />);
  const model = screen.getByRole("textbox", { name: "模型" });
  await userEvent.clear(model);
  expect(model).toHaveAttribute("aria-invalid", "true");
  await userEvent.type(model, "gpt-image-2.5");
  expect(model).toHaveValue("gpt-image-2.5");
  await userEvent.click(screen.getByRole("radio", { name: "高画质" }));
  expect(screen.getByRole("radio", { name: "高画质" })).toHaveAttribute("aria-checked", "true");
  await userEvent.click(screen.getByRole("radio", { name: "高画质" }));
  expect(screen.getByRole("radio", { name: "高画质" })).toHaveAttribute("aria-checked", "true");
});

it("switches JPEG to PNG for a transparent background and disables JPEG", async () => {
  render(<Sidebar />);
  const selects = screen.getAllByRole("combobox");
  await userEvent.click(selects[3]);
  await userEvent.click(screen.getByRole("option", { name: /^透明$/ }));
  expect(screen.getByRole("radio", { name: /^PNG$/ })).toHaveAttribute("aria-checked", "true");
  expect(screen.getByRole("radio", { name: "JPEG（不支持透明背景）" })).toBeDisabled();
});
