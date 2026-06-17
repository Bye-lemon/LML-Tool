export interface NavLinkDto {
  label: string;
  url: string;
}

export interface NavGroupDto {
  name: string;
  links: NavLinkDto[];
}

export interface WebstackMirrorItemDto {
  title: string;
  url: string;
  logo?: string | null;
  description?: string | null;
}

export interface WebstackMirrorSectionDto {
  heading: string;
  subheading?: string | null;
  items: WebstackMirrorItemDto[];
}

export interface WebstackMirrorPayloadDto {
  source_url: string;
  fetched_at_ms?: number | null;
  sections: WebstackMirrorSectionDto[];
  last_sync_error?: string | null;
}
