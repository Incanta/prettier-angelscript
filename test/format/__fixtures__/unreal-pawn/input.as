UCLASS(BlueprintType)
class APawnCharacter : AActor
{
    UPROPERTY(EditAnywhere, Category = "Combat")
    float Health = 100.0;

    UPROPERTY()
    int Lives = 3;

    UFUNCTION(BlueprintCallable)
    void TakeDamage(float Amount)
    {
        Health -= Amount;
        if (Health <= 0.0)
        {
            OnDeath();
        }
    }

    void OnDeath()
    {
        Lives -= 1;
    }
}

default APawnCharacter.Health = 100.0;
