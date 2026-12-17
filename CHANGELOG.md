# Changelog

All notable changes to the editor are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html) (see CONTRIBUTING.md, "Versions").

## [Unreleased]

## [0.1.0] - 2026-12-17

First versioned release.

### Added
- Web form for pylindas `description.yml` files, checked live against the pylindas schema and the cube.link
  rules for time columns.
- Expert and contributor views. The template travels in the link; contributors send back a file or a link.
- Language fields for DE, FR, IT, EN, RM. DE, FR, IT and EN are required by default. Every multilingual field
  (cube, columns, annotation names) is asked from contributors by default.
- Start template generated from a cube shape (`tools/shape_to_description.py`).
- Import from YAML files (button, paste, drag & drop) and from LINDAS (PROD, INT, TEST).
- Automatic contributor title with the cube name and a generic default message.
- Version and commit shown in the footer; links to report problems and suggest ideas.
- Issue templates, security policy, contributor guidelines for people and AI assistants, Dependabot.
