from ._operations import Operations
from ._runtime import DdotMailError, Runtime


class DdotMail(Operations):
    """Client for the DdotsMail API. Example: DdotMail("ddm_...").send_email({...})"""


__all__ = ["DdotMail", "DdotMailError", "Runtime"]
