<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class DemandeDotationLigne extends Model
{
    protected $table = 'demande_dotation_lignes';

    protected $fillable = [
        'demande_dotation_id',
        'article_id',
        'stock_systeme_equipe',
        'quantite_restante_equipe',
        'quantite_demandee',
        'quantite_accordee',
        'quantite_recue_declaree',
        'remarque',
    ];

    protected $appends = [
        'ecart_inventaire',
        'ecart_dotation',
        'metrage_unitaire_m',
    ];

    public function article()
    {
        return $this->belongsTo(Article::class, 'article_id')->withoutGlobalScopes()->withTrashed();
    }

    /**
     * Écart d'inventaire équipe : différence entre le restant déclaré par le Chef et le stock théorique système.
     */
    public function getEcartInventaireAttribute(): int
    {
        if ($this->quantite_restante_equipe === null || $this->stock_systeme_equipe === null) {
            return 0;
        }
        return (int) $this->quantite_restante_equipe - (int) $this->stock_systeme_equipe;
    }

    /**
     * Écart de dotation : différence entre la quantité accordée par le gestionnaire et la quantité demandée par le Chef.
     */
    public function getEcartDotationAttribute(): ?int
    {
        if ($this->quantite_accordee === null) {
            return null;
        }
        return (int) $this->quantite_accordee - (int) $this->quantite_demandee;
    }

    /**
     * Pour les câbles préconnectorisés CPC (CPC_50..CPC_350), renvoie la longueur unitaire en mètres d'une pièce.
     */
    public function getMetrageUnitaireMAttribute(): ?int
    {
        $code = strtoupper((string) ($this->relationLoaded('article') ? $this->article?->code : ''));
        if (preg_match('/^CPC[_-]?(\d+)$/', $code, $m)) {
            return (int) $m[1];
        }
        return null;
    }
}
