from ._version import __version__


def _jupyter_labextension_paths():
    return [
        {
            "src": "labextension",
            "dest": "jupyterlite-webmcp",
        }
    ]


__all__ = ["__version__", "_jupyter_labextension_paths"]
